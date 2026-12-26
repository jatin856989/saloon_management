import { sys } from './db';
import { env } from './env';
import { callOut } from './http';
import { automate, baseVars, fill, normalPhone, sendWhatsApp } from './messaging';
import { notify, teamOf } from './notify';
import { featureOn, salonById, secretsOf } from './salon';
import { decrypt } from './security';
import { tenant } from './db';

/** Worker: delivers one queued message through Meta's Cloud API. */
export async function deliver(p: { messageId: string; template: string; params: string[] }) {
  const [m] = await sys`select m.*, c.phone, c.last_inbound_at from wa_messages m join wa_conversations c on c.id = m.conversation_id
    where m.id = ${p.messageId}`;
  if (!m || m.status !== 'queued') return;
  const fail = (error: string) => sys`update wa_messages set status = 'failed', error = ${error} where id = ${m.id}`;
  const s = await secretsOf(m.salon_id);
  if (!s.waPhoneId || !s.waToken) return void (await sys`update wa_messages set status = 'manual' where id = ${m.id}`);
  // Meta allows free text only within 24 hours of the customer's last message.
  const windowOpen = m.last_inbound_at && Date.now() - m.last_inbound_at.getTime() < 23.9 * 3600000;
  if (!windowOpen && !p.template)
    return void (await fail('No message from this customer in the last 24 hours. WhatsApp needs an approved template here.'));
  const content = windowOpen
    ? { type: 'text', text: { body: m.body, preview_url: true } }
    : { type: 'template', template: { name: p.template.split(':')[0], language: { code: p.template.split(':')[1] || 'en' },
        components: p.params.length ? [{ type: 'body', parameters: p.params.map((text) => ({ type: 'text', text })) }] : [] } };
  const res = await callOut('WhatsApp', `${env.WA_API}/${s.waPhoneId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${decrypt(s.waToken)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: m.phone, ...content }),
  });
  const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message: string } };
  if (res.status === 429) throw new Error('WhatsApp rate limit');
  if (!res.ok || !body.messages?.[0]) return void (await fail(body.error?.message ?? `WhatsApp answered ${res.status}`));
  await sys`update wa_messages set status = 'sent', provider_id = ${body.messages[0].id}, error = '' where id = ${m.id}`;
}

type Value = {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  messages?: { id: string; from: string; type: string; text?: { body: string }; button?: { text: string }; interactive?: { button_reply?: { title: string }; list_reply?: { title: string } } }[];
  statuses?: { id: string; status: string; errors?: { title?: string; message?: string }[] }[];
};
/** Worker: one webhook delivery from Meta. Safe to run twice, because message ids are unique. */
export async function receive(value: Value) {
  const phoneId = value.metadata?.phone_number_id;
  if (!phoneId) return;
  const [owner] = await sys`select salon_id from salon_secrets where wa_phone_number_id = ${phoneId}`;
  if (!owner) return;
  const salon = await salonById(owner.salon_id);
  for (const s of value.statuses ?? []) {
    const rank = ['queued', 'sent', 'delivered', 'read'];
    if (s.status === 'failed')
      await sys`update wa_messages set status = 'failed', error = ${s.errors?.[0]?.message ?? s.errors?.[0]?.title ?? 'Not delivered'}
        where provider_id = ${s.id} and salon_id = ${salon.id}`;
    else if (rank.includes(s.status))
      await sys`update wa_messages set status = ${s.status} where provider_id = ${s.id} and salon_id = ${salon.id}
        and status in ${sys(rank.slice(0, rank.indexOf(s.status) + 1))}`;
  }
  for (const m of value.messages ?? []) {
    const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? `[${m.type}]`;
    const name = value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? '';
    await inbound(salon.id, { providerId: m.id, phone: m.from, name, text });
  }
}

export async function inbound(salonId: string, m: { providerId: string; phone: string; name: string; text: string }) {
  const salon = await salonById(salonId);
  if (!featureOn(salon, 'whatsapp')) return;
  const phone = normalPhone(m.phone);
  const isNewLead = await tenant(salonId, async (tx) => {
    const [c] = await tx`insert into wa_conversations (salon_id, phone, name) values (${salonId}, ${phone}, ${m.name})
      on conflict (salon_id, phone) do update set name = case when wa_conversations.name = '' then excluded.name else wa_conversations.name end returning *`;
    const [fresh] = await tx`insert into wa_messages (salon_id, conversation_id, direction, body, status, provider_id)
      values (${salonId}, ${c!.id}, 'in', ${m.text}, 'received', ${m.providerId}) on conflict (provider_id) do nothing returning id`;
    if (!fresh) return false; // Meta redelivers webhooks
    await tx`update wa_conversations set unread = unread + 1, last_body = ${m.text}, last_message_at = now(), last_inbound_at = now() where id = ${c!.id}`;

    const word = m.text.trim().toLowerCase();
    if (word === 'stop' || word === 'unsubscribe') {
      await tx`update customers set marketing_ok = false where phone = ${phone}`;
      await tx`update leads set stage = 'lost', note = trim(note || ' Asked to stop messages.') where phone = ${phone} and stage not in ('won','lost')`;
      await sendWhatsApp(tx, salon, { phone, body: 'Done. You will not get offers from us any more.', kind: 'auto_reply' });
      return false;
    }
    // Someone we do not know yet becomes a lead.
    const [known] = await tx`select 1 from customers where phone = ${phone} union all
      select 1 from leads where phone = ${phone} and stage not in ('won','lost') limit 1`;
    let lead = false;
    if (!known) {
      const [l] = await tx`insert into leads (salon_id, name, phone, source, interest) values (${salonId}, ${m.name || phone}, ${phone}, 'whatsapp', ${m.text.slice(0, 200)}) returning id`;
      await automate(tx, salon, 'lead_follow_up', { leadId: l!.id }, new Date(), `lead_follow_up:${l!.id}`);
      lead = true;
    }
    // The bot stays quiet for a while after a person has replied.
    if (!c!.bot_paused_until || c!.bot_paused_until < new Date()) {
      const rules = await tx`select * from auto_replies where enabled order by is_fallback, created_at`;
      const words = new Set(word.split(/[^\p{L}\p{N}]+/u));
      const hit = rules.find((r) => !r.is_fallback && r.keywords.some((k: string) => (k.includes(' ') ? word.includes(k) : words.has(k) || words.has(`${k}s`))));
      let reply = hit;
      if (!hit) {
        const [recent] = await tx`select 1 from wa_messages where conversation_id = ${c!.id} and direction = 'out' and created_at > now() - interval '12 hours' limit 1`;
        if (!recent) reply = rules.find((r) => r.is_fallback);
      }
      if (reply) await sendWhatsApp(tx, salon, { phone, body: fill(reply.reply, baseVars(salon, m.name)), kind: 'auto_reply' });
    }
    return lead;
  });
  if (isNewLead) await notify(sys, await teamOf(salonId), salonId, { title: 'New WhatsApp lead', body: `${m.name || phone}: ${m.text.slice(0, 80)}`, url: '/owner/leads' });
}
