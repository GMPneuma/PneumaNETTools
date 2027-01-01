# Pneuma's NETTools

In Foundry VTT 13, open **Add-on Modules > Install Module** and paste the [manifest URL](https://github.com/GMPneuma/PneumaNETTools/releases/latest/download/module.json) into **Manifest URL**. Install and enable libWrapper alongside NETTools in a Cyberpunk RED world.

[Netrunner tile and icon pack credits](CREDITS.txt) are included in the installed module folder.

Build and run NET Architectures for Cyberpunk RED in Foundry VTT v13. NETTools requires libWrapper and an active GM for run actions. Pneuma's CombatTools adds the shared Combat Bar and EMP integration.

GMs can open **Configure Settings > Pneuma's NETTools > Open NET Catalog**. Switch between **NET Actions**, **Programs**, **NET Objects**, **Cyberdecks**, and **Hardware** without losing selections or edits. **Save catalog** saves all edited tabs. **Cancel** discards all unsaved changes. The NetArch editor's **Catalog** shortcut opens **NET Objects** directly.

## NETTools dashboard

Open **NETTools** from Token Controls or **Open NETTools** in the module settings. The dashboard lists NetArchs linked to the current meatspace scene. When viewing a NET map, it uses the linked meatspace scene. GMs can select another physical scene in the dashboard.

1. Choose **Create NetArch** to create a native item and a NET scene, or **Link NetArch** to use an existing architecture. Linking reuses the NET map if present. Each NetArch links to one meatspace scene.
2. Choose **Edit** to set up the floors and **Save** to store your edits. Saving keeps active runs connected. Choose **Rebuild NetSpace Scene** to apply changes to the map and end its active runs. **View Scene** opens the map.
3. Set the admission options below. New NET maps start closed to Jack In.

| GM control | What it changes |
| --- | --- |
| **Allow Jack In** | Opens or closes new connections. Connected runners can finish their runs. |
| **Require AP** | Requires a discovered access point in range and line of sight. Turn this off for direct entry without an AP. |
| **Allow spectators** | Lets eligible players use **View** during a run. Turning it off removes spectator access while runners stay connected. |
| **Unlink** | Disconnects the NET map from meatspace and keeps the item and map. If runners are connected, the GM must confirm that they will be disconnected. |
| **Delete** | After confirmation, disconnects runners and deletes the NetArch item and its NET scene. |

Each successful Jack In, including Stealth Jack In, starts with all programs on the runner's equipped cyberdeck derezzed. Switching views keeps running programs active. Jack In does not restore lost REZ.

For direct entry, enable **Allow Jack In** and turn off **Require AP**. Select the Netrunner's token on the linked meatspace scene, then click **Jack In** on that NetArch's dashboard card. Players and GMs can both use this route.

## Access Points and Scanner

**Configure Settings > Pneuma's NETTools > NET Tools HUD icon color** sets the color of Interface, Access Point, and NET action icons. The default is cyan.

Choose **Scene > Place Access Point** in the NetArch editor, select a type, then click the linked physical map. Escape cancels placement. The marker starts hidden and linked. You can also drag a template from **Actors > NETTools > Access Points** and assign the NetArch in the AP editor.

Use **Token Controls > NET Tools - Access Points** to manage discoveries, labels and pulses. Scanner is a Meat Action. Its native roll card lets the GM open discovery controls. See the [Scanner guide](docs/netarch/README.md) for private reveals, bulk changes and macros.

The active GM's first startup transfers existing Scene Tools markers, discoveries, templates, colors and Scanner settings. Scene Tools hazards can use NETTools markers when both modules are enabled.

## Security cameras

Drag a Security Camera from **Actors > NETTools > Cameras** onto the Meatspace scene. The templates have 45°, 90°, and 135° vision angles and a default Vision Range of 20 scene units. Rotate the token to aim the cone. To give a runner control of the camera, select the placed camera in the Control Node's **Link to Token** field.

## Edit a NET Architecture

Open a native NET Architecture item and click **Edit NET Architecture**. A GM can also choose **Edit** on a linked NetArch card.

**Architecture** opens first. Switch to **Defenders / Watchers** for Owners and Demons or **Configuration** for network identity, music, scene artwork and Pathfinder. Edits stay in the draft as you switch tabs. A dot beside the name marks unsaved changes. **Save** applies all tabs together.

Under **Network Identity**, set a player-facing **Public Name**. The GM dashboard keeps the original item name. The NetArch item icon and public name appear above NET Actions and in the welcome terminal. Existing custom logos remain until you choose an icon in the editor header. This updates the logo immediately and leaves Root artwork unchanged. On Jack In, a nonblank **Welcome Message** opens a private terminal for the runner. These settings take effect on Save without rebuilding the map.

**Network color** sets the color of every linked Access Point. The Access Point editor shows that color and has an **Edit** button for the selected NetArch. With **Undefined Scene NetArch** selected, the color picker changes the scene's shared color for unassigned Access Points.

Use **Expand editor** and the 80-column ruler to align ASCII art. Both editors move text past column 80 onto the next line as you type or paste. **Preview** shows the unsaved message in the same 80-column, 24-line terminal players see. Enable **Typewriter** for a gradual reveal that players can click to skip. Reduced motion disables typing and cursor blinking.

Choose a **Playlist** for local playback. Runners keep hearing it in the linked Meatspace scene until Jack Out unless you uncheck **Keep playing in Meatspace while jacked in**. Spectators hear it only while watching in NetSpace. GMs also hear it while viewing NetSpace with an active runner, without joining as spectators. A three-second crossfade keeps shared playlists running silently on that listener's client. On return, they hear the same point in the music as the rest of the table. Ambient and interface sounds stay audible.

With compatible CombatTools active, a runner jacked in during combat spends one NET Action for each confirmed QuickHack or Passwall breach. Failed rolls count. Canceled dialogs and QuickHack target Jack-In and Jack Out cost nothing. Outside combat there is no NET Action limit.

Click the speaker beside **NET Actions** to mute NET music and hear the shared playlist again. The speaker appears on its own when NET Actions is hidden. Each player's mute preference carries over to future runs.

NET music uses Foundry’s playlist order and per-track Repeat and volume settings. Shuffle gets a fresh order each pass. Simultaneous starts all tracks together and loops only those marked Repeat. A single track with Repeat off plays once. Soundboard Only playlists do not start automatically. The three-second transition applies when entering or leaving NET music. Track changes use the configured Foundry fades.

- Select a floor in the horizontal map. Floors run left to right, with branch B above the main path A and branch C below. The connectors follow each floor's parent. Scroll the diagram horizontally to reach later floors.
- Choose **Add object** on a floor, then enter its name. Objects with a DV start with their catalog type’s **Default DV** (initially 6). Change **DV** on an individual placement as needed.
- For a Control Node, **Link to Token** lists eligible tokens on the linked Meatspace scene. Access Points are excluded. Replace any saved Access Point link or choose **None** for an unlinked node. On a GM-managed NetArch, taking control grants the player **Owner** on the token's base actor. This can affect every token using that actor. Use a separate actor for each independently controlled device.
- **Player Movement** applies to the linked Meatspace token while the player controls the node. **Fixed** locks position, elevation and rotation. **Rotate Only** lets the player aim a camera or turret in place. **Unrestricted** allows normal movement and rotation. GMs are exempt. New nodes default to Rotate Only. Existing nodes keep Unrestricted. Save and rebuild the linked scene to apply changes to new claims.
- Losing the last node for an actor or jacking out for any reason restores the player's previous permission. Unsafe Jack Out releases all of the runner's nodes immediately, even while Black ICE damage is pending. Existing owners keep their access. A Demon takeover releases the player's grant without assigning a new player.
- Select a floor and click **Add floor** to continue its path or **Add branch** to fork there. Native items record only a floor number and a branch letter, so NETTools infers the initial connections when opening an existing item. The Root follows the deepest endpoint (the highest floor number). Open **Floor options** (⋯) to remove the selected floor or choose **Set as Root** when endpoints tie. The Root leaves all three object slots available.
- Use **Catalog** to manage reusable types. Choose a named Black ICE or create a custom Black ICE type. Add new Demons through **Defenders / Watchers > Demons**. Existing Demon floor objects use the catalog's stats.
- **Add custom object** creates a reusable type. Its **Type label** appears in the object picker. For each extra property, choose **Placed object** to enter its value in the NetArch editor, or **Catalog type** to provide one fixed value shared by that type.
- To make a custom Black ICE, select **Black ICE** as its **Item type** and link a world Actor for its artwork and PER, SPD, ATK, DEF, and REZ. Choose **Anti-Personnel** for brain damage or **Anti-Program** for REZ damage. Damage accepts a number or dice such as `2d6+1` and can be left blank for effect-only attacks.
- Use **Add effect** to combine effects on a hit. Select any of the ten character stats for a shared rolled modifier, or add separate effects for different amounts or durations. You can also modify NET checks while the ICE is rezzed, change the runner's next-turn NET Actions, block deeper movement or safe jack-out, derez or destroy programs, ignite the runner, force unsafe jack-out, or add instructions for the GM. Anti-Program also offers destruction at zero REZ.
- Choose images or animated WebM files for catalog objects, Root markers, Player Rez Artwork and access point types. Click the artwork on a non-ICE floor object's card to override that placement. **Use catalog artwork** restores inheritance. Click **Save** to keep the change.
- Save to update the same native item. RED stores each supported object in its own row. NETTools groups rows with the same floor and branch, and stores branch connections, Root selection, and custom objects on the item. As the active GM, use **Add to NET Floor** on a matching manually placed token to save it into a free slot on that floor.

## NET scene layout

**Save** updates the architecture item and keeps runners connected. **Rebuild Required** appears when the selected scene has pending layout, artwork, object or defender changes. Existing Password DVs, File pages and Control Node links stay as built. Rebuild each linked scene separately when ready.

**Rebuild NetSpace Scene** uses the saved architecture, ends the current run and resets obstacles and generated defenders. Unsaved edits remain in the editor. **Add to NET Floor** updates both the item and the selected scene immediately.

Generating or rebuilding a NET map builds each floor as a two-by-three-square room. Each object occupies one square. Choose **Starting side** on the background preset in **Manage Scene Backgrounds**. The options are Left (default), Top, Right and Bottom. The entrance sits on the nearest grid cell to the middle of that side. The main branch extends inward along the central aisle, and successive side branches alternate across it. Walled passages connect crowded forks. The Root actor occupies a free square on the selected terminal floor. **Edge margin (px)** reserves space around the layout. A rebuild scales the grid to fit.

## Scene artwork

Edit the name in the header and click **Save** to apply it. Choosing a new item portrait updates the native item image immediately. The scene buttons are available on every tab. Use **Config Scene** to open Foundry settings for the linked NET map, **View Scene** to open the map, **Rebuild NetSpace Scene** to regenerate it from saved data, or **Place Access Point** to place a marker.

Choose **Scene background** under **Configuration** and save the architecture, then rebuild the scene to apply it to its NET map. GMs can add, rename, replace, or remove presets under **Configure Settings > Pneuma's NETTools > Manage Scene Backgrounds**. Removing a preset keeps the saved artwork on architectures that use it.

Select a name on the left to preview its image or play its video. Use **Browse** to replace custom media. Changes stay in the editor as you switch presets. **Save backgrounds** applies all edits together.

Use **Floor Color** on a background preset to give visited floors a higher-contrast outline and tint. Save the preset, then rebuild the NET scene to apply it. **Reset Floor Color** restores the standard floor and Root colors on the next rebuild.

**Use Meatspace Background** follows the linked physical scene's background on rebuild and applies a NET visual effect.

New NetArchs start with **The Net - Archive (default)**, a static 4K WebP. Select **The Net - Archive (Animated)** for the original WebM, bundled with permission. Existing animated maps keep their selection. Both presets use artwork by SolutionMaps.

## Bundled NET actors

The active GM's client creates the bundled Actors under **Actors > NETTools** in the **BlackICE**, **Blanks**, **Cameras**, **Demon**, and **NetObjects** subfolders. Their portraits and prototype token artwork ship in the module. The Object Catalog uses the 12 bundled named Black ICE by default. GMs can select a different world Actor for any Black ICE entry.

Bundled Black ICE and Demons are artwork templates. Enter the stats on the world actors before building the scene, or select actors you have already configured. NETTools leaves existing world actors unchanged.

Pneuma's NETTools is unofficial content provided under the [Homebrew Content Policy](https://rtalsoriangames.com/homebrew-content-policy/) of R. Talsorian Games and is not approved or endorsed by RTG. This content references materials that are the property of R. Talsorian Games and its licensees.

## Jack In and shared initiative

Equip a working cyberdeck and select a NET role on the runner's sheet. Right-click the body or a reachable access point and choose **Jack In**. Players can also use the dashboard. A runner without Virtuality loses meatspace vision while connected.

During an ongoing Meatspace encounter, runners already in initiative must wait for their turn. For a new combatant, NETTools adds the body and rolls initiative automatically without interrupting the current turn. The entry cost applies on the runner's first turn. After Jack Out, the body stays in the Meatspace encounter.

- **Jack In** costs one NET Action. On a generated map, regular entry outside combat automatically rolls initiative for connected runners. Initiative uses default bonuses without spending Luck. Stealth and defense checks retain their own dialogs.
- **Jack In (Stealth)** costs two NET Actions when **Allow Stealth Netrunning** is enabled. Beat every Watcher's Interface result to enter undetected. Resolve Black ICE detection checks from chat. Taking control of a node, using Zap or making a program attack breaks stealth, even if the attack misses.
- In Meatspace the **NetSpace** shortcut appears for everyone after a linked Access Point is revealed. Private AP locations stay private. Hover over the shortcut when several architectures are revealed, then choose an architecture and an action.
- The shortcut returns connected runners to their avatars. Other users can spectate an active player run when spectators are allowed. Otherwise, select a runner to **Jack In** normally or in stealth if enabled. Disabled Jack In options show the reason in the menu. Architectures requiring an Access Point still require entry at the AP. In NetSpace, **MeatSpace** returns to the linked scene without disconnecting.
- **View NetSpace** and **View Meatspace** switch views without moving the body or resetting the turn. Spectators can use **View** during a run. They see the explored architecture without controlling a runner.
- Player netrunners and spectators share floors and NET objects discovered by exploration or Pathfinder. Entering a floor reveals its passage arrows. Each runner sees their own current floor highlighted. Discoveries remain until the last player disconnects.
- As GM, select a single invading runner’s avatar to preview the shared map with that runner’s floor highlighted. Deselect it or select a defender to see the whole architecture. Previewing a runner does not change anyone’s permissions.
- Multiple runners can connect from different APs, including several controlled by one user. Select a runner's body or avatar to choose its connection. Each linked world actor can connect once. Separate unlinked NPC tokens can connect independently. When the GM jacks in a player's character, the assigned player with ownership or the sole player owner controls the run.
- Runners joining a pending encounter roll automatically. Once combat starts, new runners pay the entry cost on their first turn.
- Each runner has an avatar, programs, action budget and personal File links. Open Passwords, identified Files, Control Node claims and defenders are shared. The run resets when the last connected Meatspace body jacks out. Spectators return to Meatspace when the last player intruder leaves, even if GM runners remain.
- The body and avatar use the same combatant. With CombatTools, the Combat Bar shows the linked encounter in both views. **End Turn** advances that encounter. The GM and players handle the choice between Meat Actions and NET Actions.
- The **NET Actions** bar tracks the turn budget. A GM can use **Grant NET Actions** during a runner's turn for a temporary bonus or **End Run** to disconnect that runner.

Save older NetArchs and rebuild their scenes once to give generated floors and targets their current IDs. In NetSpace, right-click the avatar for program and movement controls, an adjacent floor to move, or a target for available actions. **Backdoor** must beat the Password DV to open the route deeper into the architecture. **Jack Out** costs one NET Action and is subject to safe exit restrictions.

## Running an architecture

**Unsafe Jack Out** is available from the avatar's Movement menu, the body menu and the dashboard. It asks for confirmation, costs no NET Actions and bypasses restrictions on safe exit. Moving the body or its original access point beyond connection range, or deleting that access point, forces the same exit without confirmation. The default range is 6 m/yd. Range Upgrade increases it to 8. The Kirama Training Deck takes precedence and limits it to 2. The GM can adjust these gear values in the catalog. Direct connections have no AP to monitor.

If a pending card is deleted, the GM can open the NETTools dashboard and choose **Review missing card** on the linked architecture. Check HP, REZ and effects before dismissing it. This clears only that pending step, leaves spent actions unchanged and continues any unsafe exit. For a damage card interrupted during application, use **Close after GM review** on the card.

Resolve outstanding checks and the exit cards for each encountered, surviving Black ICE before the runner disconnects. Evaded, undetected ICE do not count. DeckKRASH triggers an unsafe exit on effect application. KRASH Barrier protects against program-forced exits. Range loss, voluntary unsafe exits and EMP disablement bypass KRASH Barrier. CombatTools disabling the connected deck forces an unsafe exit even on a Kirama Entry or Advanced deck.

**Virus** starts by right-clicking Root on the runner's floor. The active GM names the effect and chooses a method.

- **Time** costs one NET Action to start. The activation counts as turn one. The timer advances on subsequent runner turns at Root.
- **Interface checks** cost one NET Action per attempt. Click the progress button under NET Actions or select Virus on Root again. Attempt one check per round. Each roll must beat the GM's DV. Failed attempts use the round but preserve previous successes.

Outside combat, world time supplies three-second rounds. Progress pauses away from Root. Jacking out discards unfinished work. Completed installations are recorded on the NET scene under `flags.pneuma-nettools.viruses`. The GM adjudicates the named effect.

**Eye-Dee** adds an identified File's tile and title beneath NET Actions for that runner until Jack Out. In the architecture editor, select **Link to Journal Page** on a File to open that world journal page when the runner clicks the title. Successful Eye-Dee grants the runner Observer access to that page only. Access persists after Jack Out and higher permissions are preserved. Choose **None (File artwork)** to open the artwork instead.

## Programs and NET Actions

**Control** claims a node for a runner or Demon by beating its DV. **Take Control** must beat the holder's last successful Control roll. Jacking out releases the runner's nodes.

Use the claimed node's HUD link to select its token in Meatspace. Opening the view is free and works from outside the runner's line of sight. With Combat Tools, fire a linked weapon from its token's attack menu. The confirmed attack spends one NET Action and uses the runner's attack skill and the device's weapon, ammunition, position, and line of sight. Each node can fire once per turn, or once per three seconds of world time outside combat. The first shot in an encounter adds the device to initiative at −10 if it does not already have an entry, making it a valid target for return fire.

**Poison Flatline** destroys a random installed non-Black ICE program, including inactive programs. **Hellbolt** uses the same insulation check and mild fire status as Hellhound. **Armor** uses its damage reduction from the Programs tab, defaulting to 4.

Under **Configuration** in the NET Architecture Editor, a GM can choose a Discovery Page and set a Pathfinder DV. Beating the DV adds a **Pathfinder discovery** button beneath NET Actions until jack-out. Click it to open the page. The runner gains lasting Observer access to that page only and receives a whispered link shared with GMs. Choose None to disable discovery. Older whole-journal links require a new page selection. Both File and Discovery Page selectors exclude Crew Tools journals.

Each Pathfinder roll leaves map scouting pending for the GM. **RAW Reveal** uses the roll and Passwords at the time of the check. **Reveal X levels** scouts that many levels ahead on each branch from the starting floor, even beyond Passwords. Enter 0 to close the roll without revealing anything. Neither choice enters floors or unlocks Passwords.

Open **NET Catalog** in NETTools settings and choose **Programs** or **NET Actions**. Built-in Programs show their name, class, portrait, description, and effect as a read-only reference. Custom Programs can edit their artwork and add effects based on their class. NETTools supplies the underlying checks, triggers, and target rules.

Program artwork appears in the catalog details and rezzed-program strip. On upgrade, customized portraits from older bundled program Actors are imported when the catalog has no artwork choice for that entry.

## Attacks and Black ICE

Right-click a runner, Black ICE, or Demon token to see **Zap** and the attack programs that can target it. A runner's menu also lists visible, deployed Black ICE on your floor under its own name. Anti-program attacks such as **Sword** open a program picker, and entries such as **Sword - Shield** target that running program directly. Attacks use opposed chat cards. The defender's owner or GM rolls defense. Black ICE rolls its defense automatically. On a hit, the attacker or GM rolls damage, then the target's owner or GM applies it. The GM can cancel a pending attack. NETTools tracks brain damage on the runner and REZ on programs and NET defenders. Resolve pending cards before starting another attack.

Architecture Black ICE checks Speed on encounter, pursues its target and attacks on its initiative. Waiting ICE skips its turn automatically. Attacking ICE ends its turn after its attack resolves, including any damage cards. **Slide** can evade one pursuer once per turn. Move to another floor after success to break pursuit. Waiting anti-program Black ICE can ambush enemy running programs or enemy Black ICE entering its floor. On their turn a runner can **Direct** waiting Black ICE at an eligible opponent on the same floor. The command is unavailable while the program is possessed. The GM controls Demon turns manually.

## NetArch owners

In the NetArch editor, search by name, folder, or actor ID under **Defenders / Watchers > NetArch Owners**. Select a result and click **Add Owner**, or drag the actor onto the list. Click **Save**, then **Rebuild NetSpace Scene** to apply roster changes. Removing an assignment leaves the actor and manually placed token intact. Previous single-token assignments migrate automatically.

Owners see all floors, Root and passages. Their movement and Pathfinder discoveries never reveal floors to intruders. Owners can cross Passwalls without using Backdoor. The Password stays locked for intruders. Native Black ICE ignores owners. Players can direct their Black ICE against owners, and waiting player Black ICE can ambush them.

- **Pre-placed defender** - Put the actor on a NetSpace floor with an active Interface role. The defender is automatically jacked in and rolls initiative when an intruder starts a NET encounter. No Meatspace token is required. The defender stays on the map and connected through encounter resets. New GM drops of listed actors link to their world actors.
- **Jack In** — Use a Meatspace token and an access point as usual. Both linked and unlinked tokens match by world actor ID. Range checks and jack-out work normally. Only the temporary avatar disappears on exit.

## Demons

In the NetArch editor, choose a world Demon actor in **Defenders / Watchers > Demons** and click **Add Demon**. New Demons start on the Root floor. Change the starting floor in the roster or use the trash button to remove an entry. Click **Save**, then **Rebuild NetSpace Scene** to place independent tokens on the linked NET scene. The GM controls their turns.

Each group of up to six floors allows one Demon. Branch floors and existing Demon floor objects count toward the limit. Roster entries leave all three object slots free. Removing a starting floor moves its roster entries to Root. If the new limit is exceeded, remove excess Demons or add floors before saving.

As GM, right-click a Demon actor token to see targets on its floor, or select one Demon and right-click a runner or Control Node. When an intruder starts or joins the linked encounter openly, active Demons on the NET map enter initiative automatically. Each Demon enters at one above the current highest initiative, with a minimum of 20. It keeps that score as other combatants join. The current combatant keeps their turn. **Add to Initiative** is also available for manual entry. Select the Demon to see its NET Actions. The GM chooses each action and ends the turn manually.

- **Zap** uses the actor's Interface and the same defense and damage cards as a runner. Choose a runner, an active program, Black ICE, or another Demon.
- **Control** beats the node's DV. **Take Control** must beat the current holder's total. A tie leaves ownership unchanged. The GM can establish control before the first runner jacks in. A derezzed Demon releases its nodes.
- **Activate Device** spends a separate NET Action without another Control roll. The GM handles the physical action. Each node can activate once per turn.
- **Move to Floor** moves the Demon to an adjacent floor for free. A Demon can cross a locked Password in either direction while it stays locked for runners.

These controls require a Demon actor. Older Demon floor objects are markers. Remove the marker and add the corresponding actor through the roster to use its actions.

## Cyberdecks and hardware

In **Compendium Packs → NetTools**, open **Black ICE Programs**. Drag a program onto a character sheet and install it on the cyberdeck. As GM, set the starting stats on the matching Black ICE actor or import a configured actor and assign it in **NET Catalog → NET Objects**. When rezzed, Black ICE uses the assigned actor's current stats and starts with full REZ. Existing tokens track their own REZ. Ordinary RED program items and copies from the 0.8.1 world compendium use their own item stats.

**Progmas Programs** contains the eight regular programs. **Black ICE Programs** also includes Gremlin, Shade, Typhoid Mary, and Watcher. Set up the assigned Black ICE actors using the actor-backed workflow above. Typhoid Mary takes its appearance and checks from the disguise selected when rezzing it. For an Architecture placement, pick its disguise on the floor in the NetArch editor.

- Open **Portal** by right-clicking a closed obstruction and choosing which nearby NET tokens can use it. A closed Portal can trap those runners and force an unsafe Jack Out.
- **Superballs** covers an extra Slide and then derezzes. Jacking in with multiple copies offers one free activation. **Reflector** absorbs Zap damage and deals a direct HP backlash when it goes down outside Jack Out.
- Start **Multishot** from the runner's menu. The next two Bolt activations are free and use ATK −2. **Finish Multishot** ends it early.
- **Murphy** and **Gremlin** block Slide and randomize program activation on the target's next turn. Use **Activate random program** on the affected runner, then choose a target if the selected program requires one.
- After a **Swarm** hit, the attacker can operate the victim's ordinary programs from the NET menu for the rest of that turn. The module derezzes the programs Swarm activated when the victim's next turn begins and locks the affected copies through that turn.
- Use **Possessor** on a rezzed program or player-deployed Black ICE. The NET menu lets the controller redirect its benefit or attack. If the original runner Jacks Out while the program is possessed, the Possessor item takes its place on the controller's deck as a copy.
- **Shadow** clears active Boosters or restricts safe Jack Out and Black ICE Programs next turn if none were active. **Shade** applies both effects and needs a Pathfinder result of 14 to detect. **Watcher** deals direct HP damage, blocks Slide next turn, and counts as Interface 5 against stealth Jack In.

NETTools reads the equipped RED cyberdeck and its installed upgrades. It recognizes compendium source IDs and also checks item names. Unequipped decks and loose hardware grant no bonuses. GMs can disable individual rules, edit descriptions, and adjust the listed numeric values. RED and the table handle installation restrictions.

- **Jack In** offers optional bonuses in a private chat card. Microtech Scout grants a free Pathfinder roll, Microtech Warrior can rez Armor for free, and Kestrel 2 can rez up to two installed Speedy Gonzalvez copies for free. Choose the bonus before acting or moving. Hummingbird adds one NET Action per turn by default.
- **Kirama Entry** and **Kirama Advanced** treat unsafe exits as safe while the deck is operational. EMP disablement bypasses that protection. Kirama Training limits range and doubles brain damage. MicroMate doubles brain damage. Range Upgrade applies at connection and movement.
- **Recovery** uses programs destroyed through NETTools. Phoenix restores on safe jack-out. Backup Drive restores non-Black ICE programs at combat end, even after an earlier jack-out. Outside combat, recovery runs at jack-out. Removing the drive clears its backups. Programs that cannot fit stay in inventory.
- **Smithy** is on the Meatspace runner menu. It swaps all installed Swords and Banhammers and spends the turn's NET budget. **Swifty Clean** allows one Cloak action per run, rolling twice and keeping the higher result. **Defense Sequencer** rezzes an unused Armor on the next turn. **Snaketrap** prevents the first random program destruction per run.
- Right-click your own runner and choose **Rez [program] (Lying in Wait)** to deploy Black ICE on your floor. In **NET Catalog > NET Objects**, set **Player Rez Artwork** to give Black ICE rezzed from a deck its own token art. **Direct** a rezzed Black ICE by opening another runner's menu on the same floor. Aerie lets Raven destroy a Defender. Bushido Accelerator adds 2 SPD to Killer per installed copy. Feline Instinct gives Sabertooth an extra 1d6 damage per program it destroys during the run. Hangry Hangry Dragon restores Dragon's REZ after a destruction. Swamp Mist changes Wisp's brain damage to 2d6.
- **Insulated Wiring** and **KRASH Barrier** protect against ignition and program-forced disconnects respectively. CombatTools excludes decks with **Hardened Circuitry** from EMP and Microwaver targeting. EMP disablement of the connected deck forces an unsafe jack-out immediately, even off turn. Resolve pending checks and unsafe exit hits before removing the avatar. A disabled deck cannot jack back in.

## Development

Use Node.js 22.13 or newer and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm test:browser
```

Edit module code in `src/scripts/` and metadata in `module.json`. The build writes the installable module to `dist/`. To install locally, copy the contents of `dist/` into `Data/modules/pneuma-nettools/`.

### Live Foundry checks

Use separate GM and player clients in a test world. These checks complement the automated tests.

1. Connect two runners through different APs. Open a Password with one runner and verify that both see the route. Check that each runner keeps their own NET Actions and File links after switching views and reloading.
2. Have a spectator follow the run. Advance a turn from NetSpace and verify that both Combat Bars advance once. Confirm that ending one connection leaves the other runner in place.
3. Have a Demon claim a node, then have a runner tie and beat its Control total. Verify that only a higher roll transfers ownership and that device activation costs a separate action.
4. Test loss of AP range and EMP disablement separately. Resolve any pending attack and each applicable Black ICE exit card. Verify that the avatar disappears after the last card resolves and that the body stays in place.
5. End combat after a runner with Backup Drive has disconnected. Check that eligible programs return exactly once.
