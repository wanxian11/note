export function uid(prefix = 'n'): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function newShareId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  let hex = '';
  bytes.forEach((x) => {
    hex += ('0' + x.toString(16)).slice(-2);
  });
  return 'n' + hex;
}

export function shortHashId(encoded: string): Promise<string> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(encoded)).then((buf) => {
    let hex = '';
    Array.from(new Uint8Array(buf))
      .slice(0, 5)
      .forEach((b) => {
        hex += ('0' + b.toString(16)).slice(-2);
      });
    return 'n' + hex;
  });
}
