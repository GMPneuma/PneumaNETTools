# NETTools releases

Publish each NETTools release as a stable GitHub release and explicitly mark it Latest (`--latest`). This keeps Foundry's standard `/releases/latest/download/module.json` URL on the newest published build.

Publish the matching `module.json` and `pneuma-nettools.zip` assets. After publishing, verify that the standard manifest reports the released version and that its ZIP URL is reachable.
