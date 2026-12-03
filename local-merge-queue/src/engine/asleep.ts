// The PC sleeps: Sonar's server writes its file at the sleep and removes it at the wake. The queue depends on that file
// of Sonar's home, as on its routes (./notify.ts).

import { existsSync } from "node:fs";
import { sonarPaths } from "../lib/sonar-home";
import { queueSettings } from "./settings";

export const asleep = () => existsSync(sonarPaths(queueSettings().home).asleep);
