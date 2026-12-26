import { Copy, Download, Printer, Share2 } from 'lucide-react';
import { btn, Button, Card, Empty, Title, useToast } from '../ui';
import { useDesk } from './ctx';

export default function SharePage() {
  const { salon } = useDesk();
  const toast = useToast();
  const base = `/s/${salon.slug}/`, link = `${location.origin}${base}`;
  if (salon.status !== 'active') return <><Title>QR and link</Title><Empty icon={Share2} title="Almost there" text="Your QR code works as soon as we approve your salon." /></>;
  const text = `Book your next visit at ${salon.name} and get our app: ${link}`;
  return <div><Title>QR and link</Title><div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
    <div className="print mx-auto w-full max-w-sm overflow-hidden rounded-3xl bg-white text-center text-[#1b1420]"><div className="bg-accent px-6 pt-8 pb-10 text-on-accent"><h2 className="text-3xl">{salon.name}</h2><p className="mt-1">Book your next visit from your phone</p></div><div className="-mt-5 px-8 pb-7"><img src={`${base}qr.svg`} alt={`QR code for ${salon.name}`} width={260} height={260} className="mx-auto aspect-square w-full max-w-65 rounded-2xl bg-white p-3 shadow-sm" /><p className="mt-3 text-xl font-bold">Scan to get our app</p><p className="text-sm">Works on Android and iPhone. No store needed.</p></div></div>
    <div className="space-y-4"><Card className="p-5"><h2 className="text-lg">Your app link</h2><p className="my-3 rounded-xl bg-soft p-3 break-all select-all">{link}</p><div className="flex flex-wrap gap-2"><Button icon={Copy} onClick={async () => { await navigator.clipboard.writeText(link); toast('Link copied'); }}>Copy link</Button><a className={btn('soft')} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Share2 className="size-5" />WhatsApp</a><a className={btn('soft')} href={`${base}qr.png`} download><Download className="size-5" />QR image</a><Button kind="soft" icon={Printer} onClick={() => print()}>Print poster</Button></div></Card>
      <Card className="p-5"><h2 className="text-lg">Help customers install it</h2><ol className="mt-2 list-decimal space-y-1.5 pl-5"><li>They scan the code with the phone camera.</li><li><b>Android:</b> tap Install on the page.</li><li><b>iPhone:</b> open in Safari, tap Share, then Add to Home Screen.</li><li>Your logo appears on their phone like any other app.</li></ol></Card>
      {salon.website_url ? <Card className="p-5"><h2 className="text-lg">Your website</h2><p className="mt-1">Linked in the app: <a className="font-medium text-accent-ink" href={salon.website_url} target="_blank" rel="noreferrer">{salon.website_url}</a></p><p className="mt-2 text-sm text-mute">Book button for the website: {link}book</p></Card> : <Card className="p-5"><h2 className="text-lg">Want your own website?</h2><p className="mt-1 text-mute">We build it and link it with this app. Ask us.</p></Card>}</div></div></div>;
}
