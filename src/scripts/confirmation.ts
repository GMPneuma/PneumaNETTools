export async function confirmAction(title: string, content: string, label: string): Promise<boolean> {
  const choice = await foundry.applications.api.DialogV2.wait({
    window: {title}, content, modal: true, rejectClose: false,
    classes: ["pnt-confirmation-dialog"],
    position: {width: 440},
    buttons: [
      {action: "cancel", label: "Cancel", default: true},
      {action: "confirm", label},
    ],
    render: (_event, dialog) => dialog.element.querySelector<HTMLButtonElement>('button[data-action="cancel"]')?.focus(),
  });
  return choice === "confirm";
}
