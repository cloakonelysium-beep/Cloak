/**
 * Paused for the post-quantum upgrade (Bob, Dec 12): nothing new goes in through the app. Shields, deposits, private
 * sends and trades, links, launches, bids and drops are greyed out. Withdrawals, claims and refunds still work. UI only:
 * the contracts are unchanged. Set PAUSED to false to undo.
 */
export const PAUSED = true;
export const PAUSE_LABEL = "Paused for the upgrade";
export const PAUSE_TEXT = "Cloak is upgrading. New deposits, trades, bids and launches are paused for now. Withdrawals, claims and refunds still work.";

export function PauseNote() {
  return PAUSED ? <p className="hint" role="status">{PAUSE_TEXT}</p> : null;
}
