import { CalendarCheck, MessageCircle, QrCode, ReceiptText } from 'lucide-react';
import { Link } from 'react-router';
import { btn, cx } from './ui';

export default function Landing() {
  const items = [[QrCode, 'Your own app, by QR', 'Customers scan, tap Install, and your logo is on their phone. Android and iPhone, no store.'], [CalendarCheck, 'Bookings that never clash', 'Customers pick a stylist and a free time. Your calendar fills itself.'], [ReceiptText, 'Bills in seconds', 'Services, products, GST, points and split payment on one bill.'], [MessageCircle, 'WhatsApp that follows up', 'Reminders, replies, birthday wishes and leads, without you typing.']] as const;
  return <main className="mx-auto max-w-5xl px-5 py-8"><header className="flex items-center justify-between"><b className="flex items-center gap-2.5 font-display text-xl"><span className="nail h-9 w-6 bg-accent" />Salon Desk</b><Link to="/owner/" className={btn('soft', true)}>Sign in</Link></header>
    <section className="grid items-center gap-10 py-14 md:grid-cols-[1.2fr_1fr] md:py-20"><div><h1 className="text-5xl sm:text-6xl">Your salon, in every customer's pocket</h1><p className="mt-5 max-w-md text-lg text-mute">Bookings, billing, team and WhatsApp in one app. Your customers get an app with your name on it.</p><div className="mt-8 flex flex-wrap gap-3"><Link to="/owner/" className={btn()}>Add your salon</Link></div></div>
      <div className="flex items-end justify-center gap-2.5" aria-hidden>{['h-36', 'h-48', 'h-56', 'h-50', 'h-32'].map((h, i) => <span key={i} className={cx('nail w-13', h)} style={{ background: ['#a34a1a', '#0b6e6e', '#b3123f', '#3b3fa6', '#5c6618'][i] }} />)}</div></section>
    <section className="grid gap-8 border-t border-line py-10 sm:grid-cols-2">{items.map(([I, t, x]) => <div key={t} className="flex gap-4"><I className="mt-1 size-6 shrink-0 text-accent-ink" /><div><h2 className="text-xl">{t}</h2><p className="mt-1 text-mute">{x}</p></div></div>)}</section></main>;
}
