import { api } from "./api";

export type PushState = "on" | "off" | "denied" | "install" | "unsupported";
const isIos = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function pushState(): Promise<PushState> {
  // Sur iPhone, les notifications n'existent que pour une application ajoutée à l'écran d'accueil.
  if (!("PushManager" in window) || !("Notification" in window)) return isIos() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const registration = await navigator.serviceWorker.getRegistration();
  return registration && await registration.pushManager.getSubscription() ? "on" : "off";
}

export async function enablePush() {
  if (await Notification.requestPermission() !== "granted") throw new Error("Autorisez les notifications dans les réglages de votre navigateur.");
  const [{ key }, registration] = await Promise.all([api<{ key: string }>("/push/key"), navigator.serviceWorker.ready]);
  const subscription = await registration.pushManager.getSubscription()
    ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  await api("/push/subscribe", { body: { endpoint, keys } });
}

/** Aussi appelé à la déconnexion : l'appareil ne doit plus recevoir les alertes du compte. */
export async function disablePush() {
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  await api("/push/unsubscribe", { body: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
}
