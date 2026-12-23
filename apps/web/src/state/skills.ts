import { environmentAtomList } from "./environmentAtomList";
import { serverEnvironment } from "./server";

export const skillStatesAtom = environmentAtomList("web-skill-states", (environmentId) =>
  serverEnvironment.skills({ environmentId, input: {} }),
);

export const skillUsageAtom = environmentAtomList("web-skill-usage", (environmentId) =>
  serverEnvironment.skillUsage({ environmentId, input: {} }),
);
