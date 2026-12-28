export const setupKinds = { install: "Installation command", develop: "Development command", runtime: "Runtime version" } as const;
export type SetupKind = keyof typeof setupKinds;

export interface SetupItem {
  revision: number;
  id: string;
  kind: SetupKind;
  label: string;
  value: string;
}

export interface EnvironmentVariable {
  revision: number;
  id: string;
  name: string;
  example: string;
  hasActual: boolean;
}

export interface SetupProfile {
  revision: number;
  id: string;
  label: string;
  items: SetupItem[];
  variables: EnvironmentVariable[];
}
