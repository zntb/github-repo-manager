"use client";

import { useSyncExternalStore, type ComponentProps } from "react";

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function PostForm({ children, ...props }: Omit<ComponentProps<"form">, "method">) {
  const ready = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  return <form {...props} method="post">
    <fieldset className="client-form-fields" disabled={!ready}>{children}</fieldset>
  </form>;
}
