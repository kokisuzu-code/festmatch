async function call(name: string, ...args: unknown[]) {
  const r = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, args }),
  });
  return r.json();
}
export const saveDraft = (...args: unknown[]) => call("saveDraft", ...args);
export const saveTemplate = (...args: unknown[]) =>
  call("saveTemplate", ...args);
export const seedTemplates = () => call("seedTemplates");
export const mailCommand = (...args: unknown[]) => call("mailCommand", ...args);
export const linkMail = (...args: unknown[]) => call("linkMail", ...args);
export const saveTask = (...args: unknown[]) => call("saveTask", ...args);
export const saveSettings = (...args: unknown[]) =>
  call("saveSettings", ...args);
export const previewTemplate = (...args: unknown[]) =>
  call("previewTemplate", ...args);
export const syncGmail = () =>
  Promise.resolve({ ok: false, message: "隔離環境ではGmailと通信しません。" });
export const disconnectGmail = syncGmail;
