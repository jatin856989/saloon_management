import { Check, Download, Share, SquarePlus } from 'lucide-react';
import { useState } from 'react';
import { iso } from './api';
import { inAppBrowser, installed, isIos, useInstall } from './device';
import { Button, Card, Sheet } from './ui';

export function InstallCard({ name }: { name: string }) {
  const { ready, prompt } = useInstall();
  const [help, setHelp] = useState(false);
  const [hidden, setHidden] = useState(() => localStorage.getItem('install-later') === iso());
  if (installed() || hidden) return null;
  return <><Card className="flex items-center gap-3 p-4"><Download className="size-5 shrink-0 text-accent-ink" /><div className="flex-1"><b>Get the {name} app</b><p className="text-sm text-mute">Opens from your home screen. No store needed.</p></div>
    <div className="flex flex-col"><Button small onClick={() => (ready ? prompt() : setHelp(true))}>Install</Button><button className="min-h-9 text-sm text-mute" onClick={() => { localStorage.setItem('install-later', iso()); setHidden(true); }}>Later</button></div></Card>
    <Sheet open={help} onClose={() => setHelp(false)} title={`Add ${name} to your phone`}>
      {inAppBrowser ? <p>You are inside another app. Tap its menu (three dots) and choose <b>Open in browser</b>, then tap Install again.</p>
        : isIos ? <ol className="space-y-4">{[[Share, <>Tap <b>Share</b> in the Safari toolbar</>], [SquarePlus, <>Scroll down and tap <b>Add to Home Screen</b></>], [Check, <>Tap <b>Add</b>. The app is now on your home screen</>]].map(([I, t]: any, i) => <li key={i} className="flex items-center gap-4"><span className="grid size-12 shrink-0 place-items-center rounded-xl bg-tint text-accent-ink"><I className="size-6" /></span><span>{t}</span></li>)}</ol>
          : <p>Open the browser menu (three dots) and tap <b>Install app</b> or <b>Add to Home screen</b>.</p>}
    </Sheet></>;
}
