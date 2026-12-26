/** Whether a call (ringing, connecting or active) is in progress, readable outside React. */
let active = false;

export function setCallActiveFlag(next: boolean) {
  active = next;
}

export function callInProgress() {
  return active;
}
