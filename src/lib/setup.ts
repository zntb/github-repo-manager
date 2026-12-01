export const setupKinds = { install: "Installation command", develop: "Development command", runtime: "Runtime version" } as const;
export type SetupKind = keyof typeof setupKinds;

export interface SetupItem {
  id: string;
  kind: SetupKind;
  label: string;
  value: string;
}

export interface EnvironmentVariable {
  id: string;
  name: string;
  example: string;
  hasActual: boolean;
}

export interface SetupProfile {
  id: string;
  label: string;
  items: SetupItem[];
  variables: EnvironmentVariable[];
}
