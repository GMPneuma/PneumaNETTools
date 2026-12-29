import {activeScenes} from "./run-index.js";
import { linksFor } from "./access.js";
import { partyFor } from "./run-party.js";
import { networkFor } from "./network.js";
import { MODULE_ID } from "./run-channel.js";

declare global {interface SettingConfig {"pneuma-nettools.muteNetworkMusic":boolean}}
type SettingScope=NonNullable<Parameters<NonNullable<typeof game.settings>["register"]>[2]["scope"]>;
const muteKey="muteNetworkMusic";
export const musicMuted=()=>!!game.settings?.get(MODULE_ID,muteKey);
export const toggleMusic=()=>game.settings!.set(MODULE_ID,muteKey,!musicMuted());

const fadeMs=3000;
const warn=(error:unknown)=>console.warn("NETTools | Network playlist",error);

// Only affect this client's playlist sounds. Keep Foundry's own gain, track
// position, scheduled fades and any effects from other modules intact.
function sharedMusic() {
  const watched=new WeakSet<foundry.audio.Sound>();
  const gains=new Map<foundry.audio.Sound,GainNode>();
  let muted=false;
  let cleanup:number|undefined;

  function ramp(node:GainNode,target:number,duration:number) {
    const now=node.context.currentTime;
    const gain=node.gain;
    const from=gain.value;
    gain.cancelScheduledValues(now);
    if (!duration) {
      gain.value=target;
      return;
    }
    gain.setValueAtTime(from,now);
    gain.linearRampToValueAtTime(target,now+duration/1000);
  }
  function attenuate(sound:foundry.audio.Sound,duration:number) {
    if (!sound.context) return;
    const gain=gains.get(sound) ?? sound.context.createGain();
    ramp(gain,0,duration);
    if (!sound.effects.includes(gain)) sound.applyEffects([...sound.effects,gain]);
    gains.set(sound,gain);
  }
  function watch(track:PlaylistSound,duration=0) {
    const sound=track.sound;
    if (!muted || !sound) return;
    if (!watched.has(sound)) {
      watched.add(sound);
      sound.addEventListener("play",()=>{if (muted) attenuate(sound,0);});
    }
    if (sound.playing && (duration || !gains.has(sound))) attenuate(sound,duration);
  }
  function scan(list:Playlist,duration=0) {
    if (muted) for (const track of list.sounds.values()) watch(track,duration);
  }
  Hooks.on("createPlaylistSound",track=>watch(track));
  Hooks.on("updatePlaylistSound",track=>watch(track));
  Hooks.on("createPlaylist",list=>scan(list));
  Hooks.on("updatePlaylist",list=>scan(list));

  return (mute:boolean)=>{
    if (muted===mute) return;
    muted=mute;
    window.clearTimeout(cleanup);
    if (mute) {
      for (const list of game.playlists ?? []) scan(list,fadeMs);
      return;
    }
    for (const node of gains.values()) ramp(node,1,fadeMs);
    cleanup=window.setTimeout(()=>{
      for (const [sound,node] of gains) {
        if (sound.effects.includes(node)) sound.applyEffects(sound.effects.filter(effect=>effect!==node));
      }
      gains.clear();
    },fadeMs);
  };
}

export function selectedPlaylist() {
  const user=game.user?.id;
  const here=(typeof canvas!=="undefined" && canvas?.ready ? canvas.scene : null) ?? game.scenes?.viewed;
  if (!user || !here) return;
  const current=partyFor(here);
  if (current && (current.watchers.includes(user) || current.members.some(m=>!m.resident && (m.userId===user || game.user?.isGM))))
    return networkFor(here)?.playlistId;
  for (const net of activeScenes()) {
    if (linksFor(net)?.meatspaceSceneUuid!==here.uuid ||
        !partyFor(net)?.members.some(m=>m.userId===user && !m.resident)) continue;
    const network=networkFor(net);
    if (network?.keepPlaying && network.playlistId) return network.playlistId;
  }
}

// Foundry computes the order. A temporary seed gives each shuffle pass a fresh
// order without changing the world playlist or its currently playing tracks.
function playlistOrder(list:Playlist):PlaylistSound[] {
  const playable=()=>Array.from(list.sounds.values()).filter(track=>track.path);
  if (list.mode===CONST.PLAYLIST_MODES.SIMULTANEOUS) return playable();
  let source=list;
  if (list.mode===CONST.PLAYLIST_MODES.SHUFFLE) {
    source=list.clone({seed:Math.floor(Math.random()*0x7fffffff)},{save:false});
  }
  const ordered=Array.from(source.playbackOrder ?? []).flatMap(id=>{
    const track=list.sounds.get(id);
    return track?.path ? [track] : [];
  });
  return ordered.length ? ordered : playable();
}

// Separate Sound instances avoid broadcasting playback or stopping the GM's music.
export function registerNetworkMusic() {
  let active:Playlist|undefined;
  const sounds=new Map<foundry.audio.Sound,PlaylistSound>();
  const muteShared=sharedMusic();
  let failedId:string|undefined;
  let warning:number|undefined;
  let retry:number|undefined;
  function unavailable(id:string,reason:string) {
    active=undefined;
    muteShared(false);
    if (failedId===id) return;
    failedId=id;
    window.clearTimeout(retry);
    retry=window.setTimeout(()=>{if (failedId===id && !active) restart();},600);
    window.clearTimeout(warning);
    warning=window.setTimeout(()=>{
      if (failedId===id && !active && selectedPlaylist()===id) {
        ui.notifications?.warn(reason);
        warn(reason);
      }
    },2000);
  }
  async function play(list:Playlist,order:PlaylistSound[],index:number,simultaneous:boolean,failed=0,entering=true):Promise<void> {
    const track=order[index];
    if (!track?.path || list!==active || failed>=order.length) return;
    let sound:foundry.audio.Sound;
    try {
      sound=game.audio!.create({src:track.path,singleton:false,context:game.audio!.music});
    } catch (error) {
      warn(error);
      if (!simultaneous && failed+1<order.length) return play(list,order,(index+1)%order.length,false,failed+1,entering);
      if (!sounds.size) unavailable(list.id!,"NET music could not start. Check the audio files in "+list.name+".");
      return;
    }
    sounds.set(sound,track);
    const advance=(failures:number)=>{
      if (!sounds.delete(sound)) return;
      if (failures) {
        if (!simultaneous && failures<order.length)
          void play(list,order,(index+1)%order.length,false,failures,entering).catch(warn);
        else if (!sounds.size) unavailable(list.id!,"NET music could not start. Check the audio files in "+list.name+".");
        return;
      }
      if (simultaneous || order.length===1) {
        if (!sounds.size) muteShared(false);
        return;
      }
      const next=index+1;
      const nextOrder=next<order.length ? order : playlistOrder(list);
      if (!nextOrder.length) return muteShared(false);
      void play(list,nextOrder,next%order.length,false,0,false).catch(warn);
    };
    sound.addEventListener("end",()=>advance(0),{once:true});
    try {
      await sound.load();
      if (!sounds.has(sound)) return;
      if (sound.failed) throw Error("Could not load "+track.path);
      const duration=sound.duration;
      const fade=Math.min(track.fadeDuration ?? 0,duration ? duration*500 : Infinity);
      await sound.play({volume:musicMuted() ? 0 : track.volume,fade:entering ? fadeMs : fade,loop:!!track.repeat});
      if (!sounds.has(sound)) {
        if (sound.playing) await sound.stop();
        return;
      }
      if (sound.failed || !sound.playing) throw Error("Playback did not start for "+track.path);
      if (fade>0 && duration && Number.isFinite(duration)) {
        void sound.schedule(()=>{
          if (sounds.has(sound) && !sound.loop) return sound.fade(0,{duration:fade});
        },duration-fade/1000).catch(warn);
      }
    } catch (error) {
      warn(error);
      advance(failed+1);
      return;
    }
    failedId=undefined;
    muteShared(!musicMuted());
  }
  async function refresh(force=false) {
    const id=selectedPlaylist();
    if (failedId && id!==failedId) failedId=undefined;
    if (id && failedId===id && !force) return;
    const list=id ? game.playlists?.get(id) : undefined;
    if (list && list===active) return;
    if (!list && !active && !id) return;
    if (list && (!game.audio || game.audio.locked)) return;
    active=list;
    for (const sound of sounds.keys()) if (sound.playing) void sound.stop({fade:fadeMs}).catch(warn);
    sounds.clear();
    muteShared(false);
    if (musicMuted()) {
      active=undefined;
      return;
    }
    if (!list) {
      if (id) unavailable(id,"NET music playlist unavailable. Check the playlist in NetArch Configuration.");
      return;
    }
    if (list.mode===CONST.PLAYLIST_MODES.DISABLED) return;
    const simultaneous=list.mode===CONST.PLAYLIST_MODES.SIMULTANEOUS;
    const order=playlistOrder(list);
    if (!order.length) return unavailable(id!,"NET music has no playable tracks in "+list.name+".");
    for (let i=0;i<(simultaneous ? order.length : 1);i++) void play(list,order,i,simultaneous).catch(warn);
  }
  const sync=()=>void refresh().catch(warn);
  const restart=()=>void refresh(true).catch(warn);
  game.settings!.register(MODULE_ID,muteKey,{
    name:"Mute NET music",scope:"user" as SettingScope,config:false,type:Boolean,default:false,
    onChange:muted=>{
      if (!active) {
        if (!muted) restart();
        return;
      }
      let playing=false;
      for (const [sound,track] of sounds) if (sound.playing) {
        playing=true;
        void sound.fade(muted ? 0 : track.volume,{duration:muted ? 100 : fadeMs}).catch(warn);
      }
      muteShared(!muted && playing);
    }
  });
  Hooks.once("ready",()=>{
    Hooks.on("canvasReady",restart);
    Hooks.on("updateScene",sync);
    Hooks.on("updateItem",item=>{if (String(item.type)==="netarch") restart();});
    const reload=(list:Playlist|null|undefined)=>{
      if (!list || (list!==active && list.id!==failedId)) return;
      active=undefined;
      restart();
    };
    Hooks.on("updatePlaylist",(list,changes)=>{
      if ("mode" in changes || "sorting" in changes) reload(list);
    });
    Hooks.on("createPlaylistSound",track=>reload(track.parent));
    Hooks.on("deletePlaylistSound",track=>reload(track.parent));
    Hooks.on("updatePlaylistSound",(track,changes)=>{
      if (!track.parent) return;
      if (track.parent.id===failedId || "path" in changes || "sort" in changes) return reload(track.parent);
      for (const [sound,current] of sounds) if (current===track) {
        if ("repeat" in changes) sound.loop=track.repeat;
        if ("volume" in changes && !musicMuted()) sound.volume=track.volume;
      }
    });
    Hooks.on("deletePlaylist",sync);
    Hooks.on("deleteScene",sync);
    if (game.audio?.locked) void game.audio.unlock?.then(restart).catch(warn);
    else sync();
  });
}
