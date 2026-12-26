import { useSyncExternalStore } from 'react';
import { api } from './api';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let waiting: InstallEvent | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); waiting = e as InstallEvent; tell(); });
addEventListener('appinstalled', () => { waiting = null; tell(); });
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});

export const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Browsers inside Instagram, Facebook and the like cannot install apps. */
export const inAppBrowser = /instagram|fban|fbav|line\//i.test(navigator.userAgent);
export const useInstall = () => {
  const ready = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => waiting !== null);
  return { ready, prompt: async () => { const e = waiting; if (!e) return; await e.prompt(); await e.userChoice; waiting = null; tell(); } };
};

export const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export async function pushOn() {
  if (!pushSupported || Notification.permission !== 'granted') return false;
  return Boolean(await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription());
}
export async function enablePush(vapid: string) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them in your phone settings.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(vapid) }));
  await api('/push', { body: sub.toJSON() });
}
/** On sign-out this phone must stop getting the old user's notifications. */
export async function disablePush() {
  const sub = pushSupported ? await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null;
  if (!sub) return;
  await api('/push/remove', { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}
