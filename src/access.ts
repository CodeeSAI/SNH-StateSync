export async function keyHash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export const viewerKeyFromHash = (editorHash: string) => keyHash(`draftlatch:view:v1:${editorHash}`);

export async function makeViewerKey(editorKey: string) {
  return viewerKeyFromHash(await keyHash(editorKey));
}

export function equalKeys(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}
