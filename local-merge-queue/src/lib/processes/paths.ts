// Copied from Sonar's packages/processes/src/paths.ts.
// A folder as Sonar compares it: forward slashes, no slash at the end; on Windows and macOS, without case (their disks
// read the same folder either way by default, and the programs that run there, Claude Code and git included, write it
// either way).

// The one rule of case for paths: Linux alone tells two spellings in another case apart.
export const caseInsensitiveFolders = (platform: NodeJS.Platform = process.platform): boolean => platform === "win32" || platform === "darwin";

export const slashed = (path: string): string => path.replaceAll("\\", "/").replace(/\/+$/, "");
export const folderKey = (path: string): string => (caseInsensitiveFolders() ? slashed(path).toLowerCase() : slashed(path));
export const sameFolder = (a: string, b: string): boolean => folderKey(a) === folderKey(b);
// Inside the folder, not the folder itself, nor a folder whose name only starts alike.
export const insideOf = (path: string, folder: string): boolean => folderKey(path).startsWith(`${folderKey(folder)}/`);
