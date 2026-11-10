import * as React from "react";

type Props = { code: string; expiresInMinutes: number };

function AdminRecoveryCodeEmail({ code, expiresInMinutes }: Props) {
  return React.createElement(
    "div",
    { style: { fontFamily: "sans-serif", padding: 24 } },
    React.createElement("h1", null, "Admin recovery code"),
    React.createElement("p", null, `Your one-time recovery code:`),
    React.createElement(
      "p",
      { style: { fontSize: 28, letterSpacing: 4, fontWeight: 700 } },
      code,
    ),
    React.createElement(
      "p",
      null,
      `This code expires in ${expiresInMinutes} minutes. If you did not request it, ignore this message.`,
    ),
  );
}

export const template = {
  subject: (data: { code?: string } = {}) =>
    `Admin recovery code${data.code ? ` (${data.code})` : ""}`,
  component: AdminRecoveryCodeEmail,
};
