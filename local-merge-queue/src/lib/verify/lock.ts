// Copied from Sonar's tools/verify/lock.ts: WAITING and STARTING alone.
// One full check at a time on the machine. Each starts copies of Sonar (servers, hosts, browsers, fake `claude`), about
// 6 GB, and two at once turn page tests red under load, or push the PC to its memory limit. A full check takes a lock
// file in ~/.sonar (its process, when it started, its folder); another one waits, says which it waits for, then takes it.
// The holder touches the file every 30 s: a lock whose process is gone, or not touched for 2 minutes, is taken over
// (Windows reuses process numbers, so a live number alone proves nothing).

// What a check says when it starts waiting, then when it starts: the merge queue's time limit leaves the wait out.
export const WAITING = "waiting for it.";
export const STARTING = "The other full check is done: this one starts.";
