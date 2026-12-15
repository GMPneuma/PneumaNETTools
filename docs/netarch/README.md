# NETTools Access Points and Scanner

Enable **Pneuma's NETTools** and **libWrapper** in a Cyberpunk RED world. The active GM provisions missing templates in **Actors > NETTools > Access Points**. Existing templates and GM edits are preserved. See [NETTools setup and installation](../../README.md) for build instructions.

## Place and link an access point

1. In the NetArch editor, choose **Place Access Point**, select a type and click the linked meatspace map. Escape cancels. The new access point (AP) starts hidden and linked to that NetArch.
2. Alternatively, drag a template onto the physical map. The default types are Computer, Camera, Turret, Door Controller, Alarm Panel and Generic.
3. Right-click the AP and choose **Edit access point**. Set its name, type and NET Architecture. APs assigned to the same architecture share a color for their artwork, pulse rings and list swatches.

The architecture picker includes world items and embedded NetArch items. Import compendium entries first. An unassigned AP can be revealed, but it has no Jack In destination. **Undefined Scene NetArch Color** in the Scanner window sets the color of unassigned APs on this scene.

Under **Configure Settings > Pneuma's NETTools > Access Points > Manage Types**, GMs can create or rename types, choose artwork and disable types. Disabled types remain on existing markers and disappear from new assignments. To configure the token, choose **Edit access point** on its HUD, then **Token Properties**. Use the Scanner to stop a pulse.

## Run Scanner

A runner uses **Scanner** from their body token or character sheet. The native roll and chat card remain available. By default, the active GM's discovery window opens with the roll result. Any GM can reopen it from the chat card with **Reveal Access Points to Netrunner**. For manual discovery, use **Token Controls > NET Tools - Access Points** or right-click an AP and choose **Reveal access point**.

1. Choose the **Netrunner token** for distances and private reveals. The player-token filter limits the list to runners with player owners, including offline owners.
2. Filter by distance in scene units. Zero shows every AP. This center-to-center distance filter helps the GM choose discoveries. The GM decides what the roll reveals.
3. Change a row to apply it immediately. **Revealed to** shows the current audience. Reveal to the selected runner to grant access to its player owners. Multiple private recipients can share an AP. Clearing one runner's access leaves other private recipients in place.
4. **Reveal to all** makes the AP public. Switching a public AP to a private reveal limits it to the selected runner's owners. **Show AP name** controls the label for permitted viewers. It cannot reveal a hidden AP.
5. Choose a finite pulse or **Pulse forever**. Pulses appear to everyone who can see that AP. Reveal and pulse can be applied together. Hiding the AP stops the pulse.

For bulk edits, tick rows or use **Select All Shown**, adjust **Apply to selected**, then click **Apply**. A dash indicates mixed values. Only changed options apply. Filtering out an AP clears its selection without changing its settings. **Hide All AP's** hides every marker and label on the scene and stops all pulses, regardless of the selection.

## Discovery and connection range

Discovery lets a player see an AP. When **Require AP** is enabled, Jack In also requires an open architecture, an eligible runner, line of sight and connection range. NETTools checks movement against the original AP after connection. See [running an architecture](../../README.md#running-an-architecture) for range and unsafe exits.

Keep native AP tokens hidden. Use NETTools reveal and hide controls to manage discovery. **Above fog of war** displays the artwork without uncovering terrain. **Small vision circle** uses client-local vision with walls respected. Explored terrain can remain in fog history after the AP is hidden.

## World settings

Open **Configure Settings > Pneuma's NETTools > Access Points**.

| Setting | Behavior |
| --- | --- |
| AP reveal style | Shows artwork above fog or provides a small vision circle. |
| Vision-circle radius | Defaults to 0.5 scene units and applies only in vision mode. |
| Default Scanner selection radius | Sets the initial distance filter. Zero shows all APs. |
| Show 'Reveal to all' option | Shows or hides the public reveal controls without changing existing discoveries. |
| Pulse when revealing an AP | Supplies the default for the reveal API. The Scanner window has separate pulse controls. |
| Number of pulses | Sets the finite count from 1 to 20. The default is 5. |
| Seconds per pulse | Defaults to 1.4 seconds. Changes also affect active pulses. |
| Open GM controls after a Scanner roll | Opens the discovery window for the active GM. |

## GM macros

```js
const scanner = game.modules.get("pneuma-nettools").api.netArchScanner;
scanner.openScanner();
```

The API also exposes `edit`, `reveal`, `hide`, `pulse`, `stopPulses`, `accessPointTypes`, `typeImage`, `freshAP` and `isAP`. The reveal API adds recipients to existing discoveries. For a private reveal, pass the runner token document and set `audience` to `"runner"`. The default audience is all players. Set `pulseAudience` separately for API-triggered pulses.

Generic artwork uses Font Awesome Free 6.7.2 by Fonticons, Inc., https://fontawesome.com (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/). The tower-broadcast SVG is recolored white for Architecture tinting.
