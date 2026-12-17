declare global {
  interface Window {
    turnstile: Widget;
  }
}
type Widget = {
  render(target: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};
let script: Promise<Widget> | undefined;
function loadWidget() {
  return (script ??= new Promise<Widget>((resolve, reject) => {
    const el = document.createElement("script");
    el.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    el.onload = () => resolve(window.turnstile);
    el.onerror = () => {
      script = undefined;
      reject(Error("Could not load verification. Please retry."));
    };
    document.head.append(el);
  }));
}
export async function verifyPlanner(
  signal?: AbortSignal,
  action: "plan" | "signup" = "plan",
) {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  if (!sitekey) return;
  const widget = await loadWidget();
  signal?.throwIfAborted();
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Security check");
  const box = document.createElement("div"),
    cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  dialog.append(box, cancel);
  document.body.append(dialog);
  let id: string | undefined;
  try {
    dialog.showModal();
    return await new Promise<string>((resolve, reject) => {
      const stop = () => reject(new DOMException("Cancelled", "AbortError"));
      const timer = setTimeout(
        () => reject(Error("Verification timed out. Try again.")),
        120000,
      );
      signal?.addEventListener("abort", stop);
      dialog.onclose = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        stop();
      };
      cancel.onclick = () => dialog.close();
      id = widget.render(box, {
        sitekey,
        action,
        size: "compact",
        callback: resolve,
        "error-callback": () =>
          reject(Error("Verification failed. Please retry.")),
      });
    });
  } finally {
    dialog.close();
    dialog.remove();
    if (id) widget.remove(id);
  }
}
