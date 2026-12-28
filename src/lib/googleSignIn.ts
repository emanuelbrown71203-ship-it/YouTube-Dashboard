// What came back from Google sign-in, and what to tell the owner about it. Used by the sign-in page and,
// once a device is already in, by the message shown after connecting from Settings.
export interface GoogleResult {
  kind: string;
  name?: string;
  message?: string;
}

export function googleMessage(result: GoogleResult | null): string | null {
  if (!result) return null;
  switch (result.kind) {
    case "wrong": return `That Google account runs "${result.name ?? "a different channel"}", not the channel this dashboard is for. Sign in with the account you use for YouTube Studio.`;
    case "denied": return "Google sign-in was cancelled.";
    case "scopes": return "Google needs both YouTube boxes ticked to read your stats. Sign in again and leave them on.";
    case "nochannel": return "That Google account has no YouTube channel. Sign in again and pick the account, or the channel name, you use for YouTube Studio.";
    case "connected": return null;
    default: return result.message ?? "Google sign-in did not finish. Try again.";
  }
}
