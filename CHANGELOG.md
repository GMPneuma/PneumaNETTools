# Changelog

## 0.9.9 - 2027-01-01

- Each new Jack In, including Stealth Jack In, starts with the equipped cyberdeck's installed programs derezzed. Switching views keeps active programs running.
- Failed connections restore the previous program states. The reset costs no extra NET Actions, restores no REZ and causes no Reflector damage.

## 0.9.8 - 2027-01-01

- Minor font adjustment only. NetArch editor headings now use the surrounding interface font.

## 0.9.7 - 2027-01-01

- Added support for Visual Tools 2.2.0 effects on resolved NET attacks, Interface actions, brain damage and camera access.
- Pending and cancelled attacks do not trigger attack animations. Visual Tools remains optional.

## 0.9.6 - 2026-12-31

- Set player movement for a controlled Meatspace token to Fixed, Rotate Only or Unrestricted. New nodes default to Rotate Only. Existing nodes remain Unrestricted. GMs are exempt.
- Choose animated WebM artwork for catalog objects, Root markers, Player Rez Artwork and access point types. Override artwork on individual non-ICE floor objects or restore the catalog default.

## 0.9.5 - 2026-12-31

- Use the linked token to fire a controlled device. Each confirmed shot spends one NET Action. The first shot adds the device to the encounter at initiative −10.
- Open an owned camera from the NET HUD without needing line of sight from the runner.
- Move Demons between adjacent floors through locked Passwords while keeping those Passwords locked for runners.

## 0.9.4 - 2026-12-31

- Demons can cross Passwalls without unlocking them for intruders. Ordinary walls and sight restrictions still apply.
- Clicking a controlled camera or other linked device in the NET HUD now selects an owned token outside the runner’s sight. The HUD waits for Meatspace to load, retries a failed scene switch and rechecks control before focusing.

## 0.9.3 - 2026-12-29

- Save Gremlin, Shade, Typhoid Mary and Watcher in NET Tools architecture slots without triggering Cyberpunk RED floor validation errors.
- Use the configured Foundry file picker for artwork and backgrounds, including hosting-provider asset tabs.
- Play NET music for GMs viewing an active run. Idle residents alone do not start music.

## 0.9.2 - 2026-12-27

- Track NET Actions for confirmed QuickHack and Passwall rolls during combat. Canceled rolls and target connections remain free.
- Update Black ICE controls and use rez terminology throughout player-facing NET actions.

## 0.9.1 - 2026-12-24

- Fix Save in the NET catalog and Access Point Type Manager. Keep the latest field edits when saving and refresh access point templates.

## 0.9.0 - 2026-12-24

- Add eight programs to the Progmas Programs compendium. Superballs, Shadow, Portal, Reflector, Multishot, Murphy, Possessor and Swarm support their NET actions and effects.
- Add Gremlin, Shade, Typhoid Mary and Watcher to Black ICE Programs and the architecture catalog.
- Choose Typhoid Mary's disguise when rezzing it or placing it on a floor. Use the NET menu for Portal access, randomized activation and control of affected programs.

## 0.8.2 - 2026-12-19

- Bundle all 12 stock Black ICE programs under **Compendium Packs → NetTools**, with Cyberpunk RED system icons and the Pneuma Compendia banner.
- Read the assigned NET Catalog actor's current starting stats each time a program from the pack is rezzed. Each deployed token tracks its own REZ.
- Exclude LevelDB's runtime lock and diagnostic files from the module build.

## 0.8.1 - 2026-12-19

- Create installable Black ICE programs from existing world actors or an Actor compendium. The resulting world compendium uses the Cyberpunk RED system icons.
- Rez correctly classified deck Black ICE as a separate, targetable token on the runner's floor. Apply the optional player artwork and link the token before marking the program rezzed.

## 0.8.0 - 2026-12-19

- Add configurable network colors, inherited Access Point colors, and shortcuts to create or edit the assigned NetArch.
- Color-code Architecture floor links and show Black ICE actor stats in the catalog and on floor cards. Configure alternate artwork for Black ICE rezzed from a deck.
- Automatically register pre-placed NetArch owners as jacked in and give eligible defenders and Demons initiative when an intruder joins. Keep native Black ICE from pursuing NetArch owners.
- Keep standalone NetRunner controls below the Biomonitor and reserve space for Foundry's scene selector. Open the top available self-right-click category by default.
- Target the clicked runner or Black ICE, list deployed ICE and active programs separately, and add direct Sword and Banhammer program targets plus a target picker.
- Trigger waiting anti-program Black ICE when enemy programs or Black ICE enter its floor. Rez deck Black ICE from the runner's self-right-click menu.
- Wrap rezzed program icons into rows of three. Keep the hovered orbit above neighboring strips and open while moving between its icons.
- Use artwork directly in the Programs catalog and migrate custom portraits from older bundled program actors.

## 0.6.4 - 2026-12-18

- Roll initiative automatically when a runner joins an active Meatspace encounter. Preserve the current turn and charge the entry cost on the runner's first turn.
- Replace private Roll Initiative cards with automatic GM rolls for connected runners. Keep existing scores, default bonuses and separate Stealth and defense dialogs.

## 0.6.3 - 2026-12-18

- Add a missing runner to an active Meatspace encounter and open the player's initiative dialog so they can spend Luck and apply modifiers before Jack In.
- Use **View Meatspace** for the return action. Let GMs review missing pending cards from the dashboard.
- Reduce repeated run and chat lookups, coordinate simultaneous GM edits, and improve recovery when saving run state.

## 0.6.2 - 2026-12-17

- Show the active run's NET Actions, identified Files, Pathfinder link, and controlled nodes in both Meatspace and NetSpace, even when the NET avatar is off-screen.
- Put the network name on its own line above a centered 40 px logo. Keep the scene switch icon small with a 44 px click target.
- Increase File and Control Node artwork under NET Actions to 32 px.

## 0.6.1 - 2026-12-17

- Exclude Access Points from the Control Node token picker and block existing Access Point links from being used during a run. Replace an existing link or choose **None**, then rebuild the NetSpace scene.

## 0.6.0 - 2026-12-16

- Added standalone Security Camera actors with 45°, 90°, and 135° vision angles under **Actors > NETTools > Cameras**. They can be linked to Control Nodes.
- Made the Netrunner panel available in NetSpace and Meatspace. Moved the music and scene-switch controls into the panel, and made the Crew Tools HUD button toggle the panel in the shared dock.
- Added controlled nodes below NET Actions with their object artwork. Clicking a node locates its linked token, including on another scene. The entry clears when another runner takes control.
- With the companion Combat Tools update, linked device attacks use the runner’s attack stats and the device’s weapon and line of sight. Firing spends a NET Action and counts as the node’s activation.
- With the companion Scene Tools update, taking NET control reveals the linked Hazard Actor. Hazard token replacements preserve Control Node links, and physical Electronics/Security Tech control and NET control share the same device.

## 0.5.6 - 2026-12-16

- Let the connected player or GM safely jack out from **Interface** on the runner’s Meatspace token.
- Show **NET Actions**, **Movement**, and available **Rez Programs** when a GM right-clicks a player’s NetSpace avatar. The runner’s turn and action limits apply.
- Keep the runner selected when a GM right-clicks an owned Access Point. Skip already-connected runners in the entry choices.
- Give the **Interface** button a distinct Deck Uplink icon.
- Rename the NetArch editor’s **Reload** button to **Revert**. New roster Demons start on **Root** by default, with a choice of starting floor in the roster.
- Use the NetArch item icon above NET Actions and in the welcome terminal. Keep existing custom logos until the GM chooses an icon in the editor header.

## 0.5.5 - 2026-12-15

- NetArch owners can cross Passwalls without using Backdoor or unlocking the route for intruders. This applies to both pre-placed defenders and owners who jack in.
- Compacted the Scanner window with a two-column layout, a roll preview that fits its content and closer checkbox spacing.
- Moved the Access Point Interface button into the native right-hand HUD column beside the token.
- Removed Stop Pulsing and Open Configuration from the Access Point HUD. Open Token Properties from Edit Access Point and manage pulses in Scanner.

## 0.5.0 - 2026-12-14

- Split the NetArch editor into Architecture, Defenders and Configuration tabs. Kept scene controls visible and added folder names to the Demon picker.
- Separated Save from Rebuild. Each scene keeps its built floors, object DVs, File and Control Node links, and defenders until the GM rebuilds it. A Rebuild Required badge marks pending changes.
- Added searchable NetArch Owners. Defenders can start on the map or jack in from Meatspace. Native Black ICE ignores owners. Player Black ICE can attack them.
- Shared discovered floors between player runners and spectators. GMs can preview the player view by selecting a runner. Owner vision stays separate.
- Updated Access Point discovery, multi-architecture shortcuts and Jack In explanations. Fixed runner selection, GM context menus, spectator returns and disconnect cleanup.
- Added public network names, logos and private 80-column welcome terminals with ASCII art preview and optional typewriter playback.
- Added runner-local playlists with shuffle, repeat and a per-player mute control.
- Moved initiative prompts to private chat cards tied to each connection. Simplified roll labels and supplied attacker, action and target details for Visual Tools.
- Restored File and Pathfinder links beneath NET Actions and corrected NetObject actor portraits. Protected built-in catalog entries from deletion.

## 0.4.3 - 2026-12-12

- Fixed the File and Pathfinder discovery buttons beneath NET Actions. Clicking a button now opens the linked page directly in the journal sheet after checking the runner's Observer permission.

## 0.4.2 - 2026-12-12

- Fixed Scanner private reveals so access points save correctly and appear as Jack In options for the intended players. Existing private discoveries are read when updating an access point.
- Added Jack In to the GM dashboard for NET Architectures with **Require AP** turned off.
- Declared Foundry VTT 13 as the verified version in the module manifest.

## 0.4.1 - 2026-12-12

- Click an identified File or **Pathfinder discovery** beneath NET Actions to open its linked Journal Page on demand. Pages stay closed until clicked.
- The Pathfinder button appears when the runner beats the Discovery DV. The whispered link remains available to the runner and GMs. Buttons clear on jack-out and Observer access persists.

## 0.4.0 - 2026-12-12

Initial release for Foundry VTT 13 and Cyberpunk RED. Requires libWrapper and an active GM. Combat Tools provides optional Combat Bar and EMP integration.

- Build branching NET Architectures, place access points, and choose static or animated backgrounds.
- Run multiplayer encounters with shared floor progress, individual NET Actions, and safe or unsafe jack-out.
- Manage programs, cyberdecks, hardware, NET Actions, and NET Objects in the NET Catalog.
- Link Files and Pathfinder discoveries to journal pages. Link Control Nodes to Meatspace actors for temporary ownership.
- Run Black ICE encounters and manage Demons manually with Zap and Control.

**GM setup** — Configure Black ICE and Demon stats on your world actors before building the NET scene. The bundled templates supply artwork without stat blocks.
