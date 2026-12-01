// Copied from Sonar's packages/config/src/server-port.ts.
// SONAR_PORT: the port the server listens on, and the one its launcher and the tools ask. Not PORT, which other tools
// set too (a project's dev server, a shell). Read when asked, not on import: the tests set the variable before they start
// a server.
export const serverPort = (): string => process.env["SONAR_PORT"] ?? "4848";
