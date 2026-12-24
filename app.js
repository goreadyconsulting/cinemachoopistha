import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.0/+esm";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, CALL_ICE_SERVERS } from "./config.js";
import { createCinemaCall } from "./call.js?v=20261225-cat2";

const db=createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
const BUCKET="cinema-library";
// Current collection gets immediately-available artwork; new titles can resolve
// through Wikipedia's public PageImages API (no private API keys in GitHub).
const CURATED_POSTERS={
  antesundaraniki:"https://assets.gadgets360cdn.com/pricee/assets/product/202203/Ante-Sundharaniki-Poster_1648055227.jpg",
  walle:"https://filmartgallery.com/cdn/shop/files/WALL-E-Vintage-Movie-Poster-Original_af15a6df.jpg?v=1741753990",
  dc:"https://fr.web.img5.acsta.net/img/b1/6a/b16a65e4c8f1f36aaa2ab321fdae9f5e.jpg",
  sakhi2000:"https://m.media-amazon.com/images/M/MV5BN2Q3MmM1MWYtMWRmOC00ZWFkLWE5ZWUtNGRmNjFhYzBmY2M5XkEyXkFqcGc%40._V1_.jpg"
};
const WIKIPEDIA_PAGES={
  antesundaraniki:"Ante Sundaraniki",
  walle:"WALL-E",
  dc:"DC (film)",
  sakhi2000:"Alaipayuthey"
};
const posterLookupCache=new Map();
const FALLBACK_POSTER="./cinema-night.svg";
const $=(id)=>document.getElementById(id);
const player=$("player");
const state={ user:null,persona:null,selectedPersona:null,room:null,channel:null,callChannel:null,callGeneration:0,callConnecting:false,movies:[],status:null,
  sourcePath:null,token:0,revision:-1,scrubbing:false,joining:false,heartbeat:false,
  pendingPlay:false,subtitleNames:[],chatOpen:false,chatUnread:0,chatLastId:0,
  chatSeenIds:new Set(),chatSending:false,chatLoading:false,skipBusy:false,
  mode:null,lobby:null,lobbyRenderKey:"",lobbyEntering:false,lobbyPolling:false,
  soloLastSaved:0, lobbyLeaving:false, lobbyMismatchSince:0, chatRoomId:null, chatReady:false, chatGeneration:0, partnerOnline:null, inviteKey:null };
let toastTimer=null;
const cinemaCall=createCinemaCall({getIdentity:()=>({persona:state.persona,userId:state.user?.id}),notify:inform,onCallOpen:()=>setChatOpen(false),iceServers:CALL_ICE_SERVERS});

function inform(message){
  $("toast").textContent=message;
  $("toast").hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$("toast").hidden=true,4400);
}
function show(view){
  for(const id of ["loadingView","loginView","modeView","lobbyView","homeView","watchView"])
    $(id).hidden=id!==view;
  $("topActions").hidden=view==="loginView"||view==="loadingView";
  document.body.dataset.screen=view;
  if(view!=="watchView")$("theatre").classList.remove("theatre-expanded");
  document.body.dataset.mode=state.mode||"";
  document.body.dataset.spaceOnline=String(!!state.lobby?.joined);
  if(view==="watchView"||view==="lobbyView"||view==="homeView"){
    cinemaCall.moveTo(view==="watchView"?$("watchCallDock"):view==="lobbyView"?$("lobbyCallDock"):$("homeCallDock"));
    $("chatWidget").hidden=false;
    updateChatPresence(!!state.partnerOnline);
  }else{$("chatWidget").hidden=true;setChatOpen(false);}
  syncChatHost();
  if(view==="watchView")resetPlayerControls();
  else clearPlayerControlsTimer();
  if(state.persona){
    $("signedInName").textContent=state.persona;
    $("switchProfileBtn").textContent=state.persona.charAt(0);
    $("switchProfileBtn").style.background=state.persona==="Kittu"
      ?"linear-gradient(145deg,#bd4967,#5b3457)"
      :"linear-gradient(145deg,#8975b9,#435278)";
  }
  window.scrollTo({top:0,behavior:"auto"});
}

let controlsHideTimer=null;
let controlsPointerDown=false;
let keyboardFocusControls=false;
let keyboardNavigation=false;

function updatePlayerIndicators(){
  const cc=Array.from(player.textTracks||[]).some(track=>
    (track.kind==="subtitles"||track.kind==="captions")&&track.mode==="showing"
  );
  const muted=player.muted||player.volume===0;
  const pip=!!document.pictureInPictureElement;
  const fullscreen=!!document.fullscreenElement||!!player.webkitDisplayingFullscreen||$("theatre").classList.contains("theatre-expanded");
  const captions=$("captionsBtn"),mute=$("muteBtn"),pipButton=$("pipBtn"),full=$("fullscreenBtn");
  captions.classList.toggle("active",cc);
  captions.setAttribute("aria-pressed",String(cc));
  captions.setAttribute("aria-label",cc?"Turn subtitles off":"Turn subtitles on");
  mute.classList.toggle("active",muted);
  mute.setAttribute("aria-pressed",String(muted));
  mute.setAttribute("aria-label",muted?"Unmute":"Mute");
  mute.querySelector(".sound-on").hidden=muted;
  mute.querySelector(".sound-off").hidden=!muted;
  pipButton.classList.toggle("active",pip);
  pipButton.setAttribute("aria-pressed",String(pip));
  full.classList.toggle("active",fullscreen);
  full.setAttribute("aria-pressed",String(fullscreen));
  full.setAttribute("aria-label",fullscreen?"Exit fullscreen":"Fullscreen");
}
function updatePlayPauseIndicator(isPlaying){
  // The shared room is authoritative, rather than the local video element.
  const btn=$("playPauseBtn");
  const playing=Boolean(isPlaying);
  btn.querySelector(".music-icon-play").hidden=playing;
  btn.querySelector(".music-icon-pause").hidden=!playing;
  btn.classList.toggle("active",playing);
  btn.setAttribute("aria-pressed",String(playing));
  btn.setAttribute("aria-label",playing?"Pause movie":"Play movie");
  btn.title=playing?"Pause":"Play";
}
function playerControlsPinned(){
  return !$("watchView").hidden && (
    !state.room?.library_path || !state.room.is_playing ||
    player.paused || state.scrubbing ||
    !$("loadingVideo").hidden || !$("localPlayBtn").hidden ||
    controlsPointerDown || keyboardFocusControls
  );
}
function clearPlayerControlsTimer(){
  if(controlsHideTimer!==null){
    clearTimeout(controlsHideTimer);
    controlsHideTimer=null;
  }
}
function revealPlayerControls(){
  clearPlayerControlsTimer();
  const shell=$("playerShell");
  if($("watchView").hidden)return;
  shell.classList.add("controls-visible");
  if(!playerControlsPinned()){
    controlsHideTimer=setTimeout(()=>{
      controlsHideTimer=null;
      if(!playerControlsPinned())shell.classList.remove("controls-visible");
    },3000);
  }
}
function refreshPlayerControls(){
  if($("watchView").hidden)return;
  revealPlayerControls();
}
function resetPlayerControls(){
  clearPlayerControlsTimer();
  controlsPointerDown=false;
  keyboardFocusControls=false;
  keyboardNavigation=false;
  $("playerShell").classList.add("controls-visible");
}

function formatTime(n){
  const s=Math.max(0,Math.floor(Number.isFinite(n)?n:0));
  const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sec=String(s%60).padStart(2,"0");
  return h? h+":"+String(m).padStart(2,"0")+":"+sec:m+":"+sec;
}
function fileTitle(name){
  const clean=name.replace(/\.(mp4|mkv|webm)$/i,"").replace(/[._-]+/g," ").replace(/\s+/g," ").trim();
  const named=clean.match(/^(.*?)\s+((?:19|20)\d{2})(?:\s|$)/);
  if(named && named[1].trim())return named[1].trim()+" ("+named[2]+")";
  const raw=clean.replace(/\s+(1080p|720p|2160p|HEVC|WEB DL|BluRay|x264|x265|DDP5).*$/i,"").trim();
  if(/^wall\s*e$/i.test(raw))return "WALL·E (2008)";
  if(/^dc$/i.test(raw))return "DC (2026)";
  return raw||"Untitled movie";
}
function posterKey(movie){
  return (movie?.title||"").replace(/\((?:19|20)\d{2}\)/g,"")
    .toLowerCase().replace(/[^a-z0-9]/g,"");
}
function posterYearKey(movie){const year=movie?.title?.match(/\((19\d{2}|20\d{2})\)/)?.[1]||"";return posterKey(movie)+year;}
function curatedPoster(movie){return CURATED_POSTERS[posterYearKey(movie)]||CURATED_POSTERS[posterKey(movie)];}
function coverUrl(movie){return movie?.posterUrl||curatedPoster(movie)||FALLBACK_POSTER;}
function wikipediaPosterUrl(url){
  try {
    const parsed=new URL(url);
    // Restrict auto-sourced artwork to Wikimedia image CDNs.
    if(parsed.protocol==="https:"&&(
      parsed.hostname==="upload.wikimedia.org"||
      parsed.hostname==="commons.wikimedia.org"
    ))return parsed.href;
  }catch(_){}
  return null;
}
async function findWikipediaPoster(movie){
  const key=posterKey(movie);if(!key)return null;
  const explicit=WIKIPEDIA_PAGES[posterYearKey(movie)]||WIKIPEDIA_PAGES[key];
  const name=movie.title.replace(/\((?:19|20)\d{2}\)/g,"").trim(),year=movie.title.match(/\((19\d{2}|20\d{2})\)/)?.[1]||"";
  const norm=s=>String(s||"").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g,"");
  const wanted=norm(explicit||name),base=norm(name);
  async function query(extra){
    const params=new URLSearchParams({action:"query",format:"json",origin:"*",redirects:"1",prop:"pageimages|extracts",piprop:"thumbnail",pithumbsize:"640",pilicense:"any",exintro:"1",explaintext:"1",exchars:"500",exlimit:"10",...extra});
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    try{
      const response=await fetch("https://en.wikipedia.org/w/api.php?"+params,{mode:"cors",credentials:"omit",signal:controller.signal});
      if(!response.ok)throw Error("Poster lookup failed");
      const result=await response.json();return Object.values(result?.query?.pages||{}).filter(p=>wikipediaPosterUrl(p.thumbnail?.source));
    }finally{clearTimeout(timer);}
  }
  // Redirect-aware exact titles first, then film-aware search; don't pick unrelated thumbnails.
  const score=p=>{
    const title=norm(p.title.replace(/\s*\([^)]*\)\s*$/,"")),intro=String(p.extract||""),introLower=intro.toLowerCase();
    const matched=title===wanted||title===base||((wanted.length>=4)&&introLower.includes(name.toLowerCase())&&/dubbed|titled|known as|also called/.test(introLower));
    const film=/\b(film|movie|motion picture)\b/i.test(p.title+" "+intro);
    if(!matched||!film)return -1;
    const stated=p.title.match(/\b(19\d{2}|20\d{2})\b/)?.[1]||intro.match(/\b(19\d{2}|20\d{2})\b\s+(?:[\w-]+\s+){0,5}film\b/i)?.[1];
    if(year&&stated&&year!==stated)return -1;
    if(year&&!stated&&!intro.includes(year))return -1;
    return (title===wanted?8:title===base?6:3)+(year&&stated===year?6:0)+(p.thumbnail?.width>=240?1:0);
  };
  const choose=pages=>pages.map(p=>({p,score:score(p)})).filter(x=>x.score>=0).sort((a,b)=>b.score-a.score)[0]?.p?.thumbnail?.source;
  const exact=explicit?[explicit]:[...(year?[name+" ("+year+" film)"]:[]),name+" (film)",name];
  try{const pages=await query({titles:exact.join("|")});const url=choose(pages);if(url)return wikipediaPosterUrl(url);}catch(_){}
  try{const pages=await query({generator:"search",gsrsearch:(explicit||name)+" "+year+" film",gsrlimit:"8"});return wikipediaPosterUrl(choose(pages));}catch(_){return null;}
}
function lookupPoster(movie){
  if(movie?.localPosterUrl)return Promise.resolve(movie.localPosterUrl);
  const key=(movie?.title||"").toLowerCase(),storageKey="cinema-poster-v3:"+key;
  try{const result=JSON.parse(localStorage.getItem(storageKey)||"null");if(result?.url&&Date.now()-result.at<7*86400000&&wikipediaPosterUrl(result.url))return Promise.resolve(result.url);}catch(_){}
  const prior=posterLookupCache.get(key);
  if(prior&&Date.now()<prior.until)return prior.promise;
  const entry={until:Date.now()+120000,promise:null};
  entry.promise=findWikipediaPoster(movie).catch(()=>null).then(url=>{
    if(url){entry.until=Date.now()+7*86400000;try{localStorage.setItem(storageKey,JSON.stringify({url,at:Date.now()}));}catch(_){}}
    return url;
  });
  posterLookupCache.set(key,entry);return entry.promise;
}
function setPoster(img,movie){
  // Local artwork in the private Supabase bucket always takes precedence.
  // A curated poster covers known films; Wikipedia helps new ones.
  const source=coverUrl(movie);
  const isFeature=img.id==="featurePoster";
  img.onload=()=>{
    if(isFeature && state.movies[0]?.path===movie?.path){
      $("featureBackdrop").style.backgroundImage="url("+JSON.stringify(img.src)+")";
    }
  };
  img.onerror=()=>{
    img.onerror=null;
    if(source===FALLBACK_POSTER){return;}
    // If a hotlinked image goes away, try a different verified source.
    if(movie && !movie.localPosterUrl){
      lookupPoster(movie).then(found=>{
        if(!img.isConnected)return;
        if(found && found!==img.src){img.onerror=()=>{img.onerror=null;img.src=FALLBACK_POSTER;};img.src=found;}
        else img.src=FALLBACK_POSTER;
      });
    }else img.src=FALLBACK_POSTER;
  };
  img.src=source;
}
function makeMovieImage(movie){
  const img=document.createElement("img");
  img.loading="lazy";img.decoding="async";
  img.alt=movie.title+" poster";
  img.dataset.posterPath=movie.path;
  setPoster(img,movie);
  return img;
}
function refreshResolvedPosters(){
  for(const img of document.querySelectorAll("[data-poster-path]")){
    const movie=state.movies.find(m=>m.path===img.dataset.posterPath);
    if(movie&&img.getAttribute("src")!==coverUrl(movie))setPoster(img,movie);
  }
  if(state.movies[0]&&$("featurePoster").getAttribute("src")!==coverUrl(state.movies[0]))setPoster($("featurePoster"),state.movies[0]);
}
function loadAutomaticPosters(movies){
  for(const movie of movies){
    if(movie.localPosterUrl || movie.posterUrl || curatedPoster(movie))continue;
    lookupPoster(movie).then(url=>{
      if(!url || !state.movies.some(m=>m.path===movie.path))return;
      const latest=state.movies.find(m=>m.path===movie.path);
      if(latest&&!latest.localPosterUrl){latest.posterUrl=url;refreshResolvedPosters();}
    });
  }
}
function currentMovie(){
  const path=state.room?.library_path;
  if(!path)return null;
  return state.movies.find(m=>m.path===path)||
    {path,title:fileTitle(path),size:0,mkv:isMkv(path)};
}
function wantedPosition(room){
  if(!room)return 0;
  const elapsed=room.is_playing?Math.max(0,(Date.now()-Date.parse(room.playback_updated_at))/1000):0;
  return Math.max(0,Number(room.position_seconds||0)+elapsed);
}
function isMkv(name){return /\.mkv$/i.test(name||"");}

async function readMovies(){
  const {data,error}=await db.storage.from(BUCKET).list("",{limit:100,sortBy:{column:"name",order:"asc"}});
  if(error)throw error;
  const entries=(data||[]).filter(f=>f.id && /\.(mp4|webm|mkv)$/i.test(f.name||""))
    .map(f=>({path:f.name,title:fileTitle(f.name),size:Number(f.metadata?.size||0),mkv:isMkv(f.name)}));
  const byTitle=new Map();
  for(const movie of entries){
    const key=movie.title.toLowerCase();
    const prior=byTitle.get(key);
    if(!prior||prior.mkv&&!movie.mkv)byTitle.set(key,movie);
  }
  const movies=[...byTitle.values()].sort((a,b)=>a.title.localeCompare(b.title));
  const imageNames=new Set((data||[]).filter(f=>f.id&&/\.(jpe?g|png|webp)$/i.test(f.name||""))
    .map(f=>f.name));
  await Promise.all(movies.map(async movie=>{
    const base=movie.path.replace(/\.(mp4|webm|mkv)$/i,"");
    const candidates=[".poster.jpg",".poster.jpeg",".poster.png",".poster.webp",
      ".jpg",".jpeg",".png",".webp"];
    const match=candidates.map(ext=>base+ext).find(name=>imageNames.has(name));
    if(!match)return;
    const {data:signed,error:signError}=await db.storage.from(BUCKET).createSignedUrl(match,21600);
    if(!signError && signed?.signedUrl){
      movie.localPosterUrl=signed.signedUrl;movie.posterUrl=signed.signedUrl;
    }
  }));
  return movies;
}
let libraryRefreshBusy=false;
async function refreshMovies({quiet=false}={}){
  if(libraryRefreshBusy)return state.movies;
  libraryRefreshBusy=true;
  try{
    const movies=await readMovies();
    const unchanged=JSON.stringify(movies.map(m=>[m.path,m.size,!!m.localPosterUrl]))===JSON.stringify(state.movies.map(m=>[m.path,m.size,!!m.localPosterUrl]));
    if(quiet&&unchanged){loadAutomaticPosters(state.movies);return state.movies;}
    state.movies=movies;
    state.lobbyRenderKey="";
    renderHome(movies);
    renderWatchShelf(movies);
    loadAutomaticPosters(movies);
    if(state.room?.library_path)updatePlayingTitle();
    if(state.lobby)renderLobby();
    return movies;
  }catch(err){
    if(quiet){console.warn("Movie library:",err);return state.movies;}
    inform("Couldn't open the movie library. "+(err?.message||"Try refreshing."));
    $("movieGrid").replaceChildren();
    const p=document.createElement("p");p.className="empty-library";p.textContent="Movies couldn't load. Try Refresh.";
    $("movieGrid").append(p);
    return state.movies;
  }finally{libraryRefreshBusy=false;}
}
function filmCard(movie){
  const card=document.createElement("button");
  card.className="movie-card";card.type="button";
  card.setAttribute("aria-label","Watch "+movie.title);
  const cover=document.createElement("span");cover.className="movie-card-cover";
  cover.append(makeMovieImage(movie));
  const name=document.createElement("span");name.className="movie-title";name.textContent=movie.title;
  card.append(cover,name);
  if(movie.mkv){
    const notice=document.createElement("span");
    notice.className="movie-format";
    notice.textContent="MKV · may not play";
    card.append(notice);
  }
  card.addEventListener("click",()=>startSolo(movie).catch(err=>inform(err.message)));
  return card;
}
function renderHome(movies){
  const grid=$("movieGrid");grid.replaceChildren();
  if(!movies.length){
    const p=document.createElement("p");p.className="empty-library";
    p.textContent="No movies in the library yet.";grid.append(p);
  } else for(const movie of movies)grid.append(filmCard(movie));
  const featured=movies[0]||null;
  $("featureTitle").textContent=featured?.title||"Movie night";
  $("featureMeta").textContent=featured
    ?(featured.title.match(/\((\d{4})\)/)?.[1]||"Your private screening")
    :"Just the two of us";
  $("featureDescription").textContent=featured
    ?"Pick a film and enjoy your own private screening.":"Add a movie to start your private screening.";
  setPoster($("featurePoster"),featured);
  $("featureBackdrop").style.backgroundImage="url("+JSON.stringify(FALLBACK_POSTER)+")";
  $("watchTogetherBtn").disabled=!featured;
}
function renderWatchShelf(movies){
  const grid=$("watchMovieGrid");grid.replaceChildren();
  for(const movie of movies){
    const item=document.createElement("button");item.className="watch-movie-item";item.type="button";
    if(movie.path===state.room?.library_path)item.classList.add("selected");
    item.setAttribute("aria-label","Play "+movie.title);
    const img=makeMovieImage(movie);
    const detail=document.createElement("span");detail.textContent=movie.title;
    if(movie.mkv){
      const note=document.createElement("small");note.className="movie-mkv";note.textContent=" · MKV";
      detail.append(note);
    }
    item.append(img,detail);
    item.addEventListener("click",()=>selectMovie(movie));
    grid.append(item);
  }
}
async function readStatus(){
  const {data,error}=await db.rpc("get_cinema_status");
  if(error)throw error;
  state.status=data;
  updateHomePresence();
  if(!$("watchView").hidden)updatePresence(data.active||[]);
  return data;
}
function updateHomePresence(){
  const s=state.status;
  const active=s?.active||[];
  const other=active.find(p=>p!==state.persona);
  const progress=Number(s?.position_seconds||0);
  $("watchTogetherText").textContent="Play movie";
  $("homePresence").textContent=other?other+" is watching now.":"";
}
function updatePresence(names){
  for(const name of ["Kittu","Subbu"]){
    const node=$("presence"+name);
    node.classList.toggle("online",(names||[]).includes(name));
    node.setAttribute("title",(names||[]).includes(name)?name+" is here":name+" hasn't joined");
  }
}
async function showHome({release=true}={}){
  if(release && state.room)await leaveCinema();
  if(release){
    try{sessionStorage.removeItem("cinema-solo-path");}catch(_){}
  }
  state.mode="solo";
  try{sessionStorage.setItem("cinema-intent","solo");}catch(_){}
  show("homeView");
  await refreshMovies();
}
function choosePersona(persona){
  if(!["Kittu","Subbu"].includes(persona))return;
  state.selectedPersona=persona;
  $("profilePicker").hidden=true;
  $("pinStage").hidden=false;
  $("pinProfileName").textContent=persona;
  $("pinInitial").textContent=persona.charAt(0);
  $("pinAvatar").className="profile-avatar pin-avatar "+(persona==="Kittu"?"avatar-kittu":"avatar-subbu");
  $("pinInput").value="";
  $("entryMessage").textContent="";
  $("pinInput").focus();
}
function backToProfiles(){
  state.selectedPersona=null;
  $("pinInput").value="";
  $("pinStage").hidden=true;
  $("profilePicker").hidden=false;
  $("entryMessage").textContent="";
  $("chooseKittu").focus();
}
async function submitPin(event){
  event.preventDefault();
  if(state.joining || !state.selectedPersona)return;
  const value=$("pinInput").value.trim();
  if(!/^[0-9]{4}$/.test(value)){
    $("entryMessage").textContent="Enter your four-digit PIN.";
    return;
  }
  state.joining=true;
  $("pinSubmitBtn").disabled=true;
  $("pinSubmitBtn").textContent="Checking…";
  $("entryMessage").textContent="";
  try{
    let {data:{user}}=await db.auth.getUser();
    if(!user){
      const {data,error}=await db.auth.signInAnonymously();
      if(error)throw error;
      user=data.user;
    }
    const {data:approved,error:pinError}=await db.rpc("verify_cinema_pin",{
      p_persona:state.selectedPersona,
      p_pin:value
    });
    if(pinError)throw pinError;
    if(!approved){
      $("entryMessage").textContent="Incorrect PIN or temporarily locked. Please try again.";
      $("pinInput").value="";
      $("pinInput").focus();
      return;
    }
    state.user=user;
    state.persona=state.selectedPersona;
    state.selectedPersona=null;
    $("pinInput").value="";
    $("pinStage").hidden=true;
    $("profilePicker").hidden=false;
    state.joining=false;await enterLobby();
  }catch(err){
    $("entryMessage").textContent=err?.message||"Couldn't sign in.";
  }finally{
    state.joining=false;
    $("pinSubmitBtn").disabled=false;
    $("pinSubmitBtn").innerHTML='Continue <span aria-hidden="true">→</span>';
  }
}
async function switchProfile(){
  if(state.room)await leaveCinema();
  if(state.lobby?.joined)await leaveLobby(true);
  const {error}=await db.auth.signOut();
  if(error){inform(error.message);return;}
  state.user=null;state.persona=null;state.selectedPersona=null;state.status=null;
  state.mode=null;state.lobby=null;state.chatRoomId=null;state.chatReady=false;state.chatGeneration++;state.partnerOnline=null;state.inviteKey=null;resetChat();
  try{sessionStorage.removeItem("cinema-intent");sessionStorage.removeItem("cinema-solo-path");}catch(_){} 
  $("pinInput").value="";
  $("pinStage").hidden=true;
  $("profilePicker").hidden=false;
  show("loginView");$("entryMessage").textContent="";
}

function showExperienceChooser(){
  disconnectLobbyCall().catch(console.warn);
  state.mode=null;
  state.lobby=null;
  state.lobbyRenderKey="";
  try{
    sessionStorage.removeItem("cinema-intent");
    sessionStorage.removeItem("cinema-solo-path");
    sessionStorage.removeItem("cinema-open-watch");
  }catch(_){}
  $("modeGreeting").textContent="Hi "+(state.persona||"there")+" — what are we watching tonight?";
  show("modeView");
}
async function returnToChoices(){
  if(state.room&&state.mode==="together"){state.lobby=await callLobby("stop");spaceHint("space-updated");}
  if(state.room)await leaveCinema();
  if(state.lobby?.joined){state.mode="together";try{sessionStorage.setItem("cinema-intent","together");}catch(_){}show("lobbyView");renderLobby();syncSpaceChat(state.lobby).catch(console.warn);}
  else await enterLobby();
}
function soloSaveKey(path=state.room?.library_path){
  return "cinema-solo-progress-"+(state.persona||"guest")+"-"+encodeURIComponent(path||"");
}
function storeSoloProgress(force=false){
  if(state.mode!=="solo"||!state.room?.library_path)return;
  if(!force && Date.now()-state.soloLastSaved<5000)return;
  state.soloLastSaved=Date.now();
  try{
    localStorage.setItem(soloSaveKey(),JSON.stringify({
      path:state.room.library_path,
      position:player.readyState>=1?player.currentTime:
        Number(state.room.position_seconds||0)
    }));
  }catch(_){}
}
async function startSolo(movie){
  if(!movie?.path)return;
  if(state.room)await leaveCinema();
  state.mode="solo";
  state.sourcePath=null;
  state.revision=-1;
  state.soloLastSaved=0;
  let startingAt=0;
  try{
    const progress=JSON.parse(localStorage.getItem(soloSaveKey(movie.path))||"null");
    if(progress?.path===movie.path && Number.isFinite(Number(progress.position)))
      startingAt=Math.max(0,Number(progress.position));
    sessionStorage.setItem("cinema-intent","solo");
    sessionStorage.setItem("cinema-solo-path",movie.path);
  }catch(_){}
  state.room={
    id:"solo",library_path:movie.path,position_seconds:startingAt,
    is_playing:false,revision:0,playback_updated_at:new Date().toISOString()
  };
  show("watchView");
  $("backHomeBtn").textContent="← Your space";
  $("playingTitle").textContent=movie.title;
  $("playerNote").hidden=true;
  updatePlayerIndicators();
  await applyRoom({...state.room});
}


let lobbyQueue=Promise.resolve();
async function callLobby(action="status",movie=null){
  const request=async()=>{
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),15000);
    let data,error;
    try{({data,error}=await db.rpc("cinema_lobby_action",{p_action:action,p_movie:movie}).abortSignal(controller.signal));}
    finally{clearTimeout(timeout);}
    if(error)throw error;
    return data;
  };
  const task=lobbyQueue.then(request,request);
  lobbyQueue=task.catch(()=>{});
  return task;
}
function findLobbyMovie(path){
  return state.movies.find(m=>m.path===path)||
    (path?{path,title:fileTitle(path),size:0,mkv:isMkv(path)}:null);
}
function renderLobby(){
  const lobby=state.lobby;if(!lobby)return;
  const partner=state.persona==="Kittu"?"Subbu":"Kittu";
  const heartbeatOnline=!!(state.persona==="Kittu"?lobby.subbu_online:lobby.kittu_online);
  const online=state.presenceKnown?!!state.presenceOnline:heartbeatOnline;
  const together=!!lobby.joined&&online;
  document.body.dataset.spaceOnline=String(!!lobby.joined);cinemaCall.setLobbyPresent(together);
  $("lobbyTitle").textContent="Hi, "+state.persona;$("lobbyHint").textContent=online?partner+" is online.":"Your private space is ready.";
  updateChatPresence(online);
  if(online&&state.partnerOnline!==true)inform(partner+" is online");state.partnerOnline=online;
  const own=state.persona==="Kittu"?lobby.kittu_pick:lobby.subbu_pick;
  const theirs=state.persona==="Kittu"?lobby.subbu_pick:lobby.kittu_pick;
  const incoming=!!theirs&&!lobby.selected_path,outgoing=!!own&&!lobby.selected_path&&!incoming,invitePath=incoming?theirs:own;
  $("spaceInvitation").hidden=!incoming&&!outgoing;
  $("spaceInviteTitle").textContent=invitePath?(findLobbyMovie(invitePath)?.title||fileTitle(invitePath)):"";
  $("spaceInviteHint").textContent=incoming?partner+" invited you to watch together.":outgoing?"Invitation sent to "+partner+".":"";
  $("spaceInviteAccept").hidden=!incoming;$("spaceInviteDecline").hidden=!incoming;$("spaceInviteCancel").hidden=!outgoing;$("spaceInviteAccept").disabled=!online;
  const incomingKey=incoming?theirs:null;
  if(incomingKey&&state.inviteKey!==incomingKey)inform(partner+" invited you to watch "+(findLobbyMovie(theirs)?.title||fileTitle(theirs)));
  state.inviteKey=incomingKey;
  const search=$("spaceMovieSearch").value.trim().toLowerCase();
  const key=JSON.stringify({own,theirs,online,phase:lobby.phase,search,paths:state.movies.map(m=>m.path)});
  if(state.lobbyRenderKey===key)return;state.lobbyRenderKey=key;
  const grid=$("lobbyMovieGrid");grid.replaceChildren();
  const movies=state.movies.filter(m=>m.title.toLowerCase().includes(search));
  if(!movies.length){const p=document.createElement("p");p.className="empty-library";p.textContent=search?"No matching movies.":"No movies to display yet.";grid.append(p);}
  for(const movie of movies){
    const card=document.createElement("article");card.className="space-movie-card";
    const cover=document.createElement("div");cover.className="space-cover";cover.append(makeMovieImage(movie));
    const title=document.createElement("strong");title.textContent=movie.title;
    const actions=document.createElement("div");actions.className="space-movie-actions";
    const invite=document.createElement("button");invite.className="space-button";invite.type="button";invite.textContent=own===movie.path?"Invited":"Invite to watch";
    invite.disabled=!online||!!theirs||!!lobby.selected_path||own===movie.path;invite.addEventListener("click",()=>chooseLobbyMovie("invite",movie.path));
    const solo=document.createElement("button");solo.type="button";solo.className="quiet-button";solo.textContent="Watch solo";solo.disabled=!!lobby.selected_path||!!own||!!theirs;
    solo.addEventListener("click",()=>startSolo(movie).catch(err=>inform(err.message)));
    actions.append(invite,solo);card.append(cover,title,actions);grid.append(card);
  }
}
async function syncSpaceChat(lobby){
  const id=lobby?.joined?lobby.room_id:null;if(!id)return;
  if(state.chatRoomId!==id){state.chatRoomId=id;state.chatReady=false;state.chatGeneration++;resetChat();}
  if(!state.chatReady&&!state.chatLoading)await loadChatHistory(id);
}
async function receiveLobby(data){
  if(!state.mode||state.lobbyLeaving)return;state.lobby=data;
  if(data?.joined){connectLobbyCall().catch(err=>console.warn("Call:",err));syncSpaceChat(data).catch(console.warn);}
  renderLobby();if(state.mode!=="together")return;
  if(data?.phase==="watching"&&data?.joined&&!$("lobbyView").hidden&&!state.joining)await enterCinema();
  else if(data?.phase!=="watching"&&!$("watchView").hidden&&state.room){
    if(!state.lobbyMismatchSince)state.lobbyMismatchSince=Date.now();
    if(data?.joined&&!data?.selected_path&&((data.kittu_online&&data.subbu_online)||Date.now()-state.lobbyMismatchSince>=45000)){
      state.lobbyMismatchSince=0;await leaveCinema();show("lobbyView");renderLobby();inform("Screening ended. Your private space is still open.");
    }
  }else state.lobbyMismatchSince=0;
}
async function enterLobby({openCall=false,stayInSpace=false}={}){
  if(state.lobbyEntering)return;
  state.lobbyEntering=true;
  state.mode="together";
  try{sessionStorage.setItem("cinema-intent","together");}catch(_){}
  show("lobbyView");
  $("lobbyTitle").textContent="Opening your movie-night lobby…";
  try{
    const lobby=await callLobby("join");
    if(state.mode!=="together"||state.lobbyLeaving){if(lobby?.joined)await callLobby("leave");return;}
    state.lobby=lobby;
    if(lobby?.joined){connectLobbyCall().catch(err=>console.warn("Call:",err));syncSpaceChat(lobby).catch(console.warn);}
    if(openCall)cinemaCall.open();
    renderLobby();
    await refreshMovies();
    if(state.mode==="together"&&!stayInSpace)await receiveLobby(await callLobby("status"));else renderLobby();
  }catch(err){
    // A temporary auth/storage/connection failure must never clear call recovery.
    inform(err?.message||"Reconnecting to your space…");
    $("lobbyHint").textContent="Reconnecting to your private space…";
  }finally{state.lobbyEntering=false;}
}
function spaceHint(event){state.callChannel?.send({type:"broadcast",event,payload:{}}).catch(()=>{});}
async function chooseLobbyMovie(action,path){
  if(state.mode!=="together"||$("lobbyView").hidden)return;
  try{
    const data=await callLobby(action,path);spaceHint("space-updated");await receiveLobby(data);
  }catch(err){inform(err?.message||"Couldn't update your choice.");}
}
async function leaveLobby(silent=false){
  state.lobbyLeaving=true;
  await disconnectLobbyCall();
  if(state.lobby?.joined){
    try{await callLobby("leave");}
    catch(err){if(!silent)inform(err?.message||"Couldn't leave the lobby.");}
  }
  state.lobby=null;state.chatRoomId=null;state.chatReady=false;state.chatGeneration++;state.partnerOnline=null;state.inviteKey=null;resetChat();
  state.lobbyRenderKey="";
  state.lobbyLeaving=false;
}
async function pollLobby(heartbeat=false){
  if(!state.mode||state.lobbyPolling||state.lobbyEntering||state.joining||state.lobbyLeaving||
    ($("watchView").hidden && $("lobbyView").hidden && $("homeView").hidden))return;
  state.lobbyPolling=true;
  try{
    // Every status request is now a server-side heartbeat for a verified lobby seat.
    const data=await callLobby("status");
    if(state.lobbyLeaving||!state.mode)return;
    const wasJoined=!!state.lobby?.joined;
    if(!data?.joined)await receiveLobby(await callLobby("join"));else await receiveLobby(data);
    if(!wasJoined&&state.lobby?.joined)refreshMovies({quiet:true}).catch(console.warn);
  }catch(err){
    console.warn("Movie lobby:",err?.message||err);
  }finally{state.lobbyPolling=false;}
}

async function fetchRoom(id){
  const {data,error}=await db.from("watch_rooms").select("*").eq("id",id).single();
  if(error)throw error;
  return data;
}

async function enterCinema(){
  if(state.mode!=="together"||state.joining)return;
  state.joining=true;
  try{
    // A private, server-approved selection is required before joining the screen.
    const lobby=await callLobby("status");
    if(!lobby?.joined||lobby.phase!=="watching"||!lobby.selected_path)
      throw Error("Both of you must agree on a movie first.");
    state.lobby=lobby;
    const {data:id,error}=await db.rpc("enter_shared_cinema");
    if(error)throw error;
    const room=await fetchRoom(id);
    if(room.library_path!==lobby.selected_path)
      throw Error("The selected film changed. Return to the lobby.");
    state.room=room;state.revision=-1;state.sourcePath=null;state.lobbyMismatchSince=0;
    try{sessionStorage.setItem("cinema-open-watch","1");}catch(_){}
    show("watchView");
    $("backHomeBtn").textContent="← End screening";
    updatePlayerIndicators();
    await refreshMovies();
    await applyRoom({...room});
    setChatOpen(false);
    // Chat and Realtime are recoverable enhancements. Their failures never close the movie.
    syncSpaceChat(state.lobby).catch(err=>console.warn("Chat:",err));
    subscribeCinema(id).catch(err=>console.warn("Realtime:",err));
    loadNewChat(id).catch(err=>console.warn("Chat:",err));
  }catch(err){
    inform(err?.message||"Couldn't open the cinema.");
    if(state.room)await leaveCinema();
    show("lobbyView");
    renderLobby();
  }finally{state.joining=false;}
}
async function leaveCinema(){
  if(state.mode==="solo")storeSoloProgress(true);
  state.lobbyMismatchSince=0;
  resetPlayerControls();
  try{sessionStorage.removeItem("cinema-open-watch");}catch(_){}
  setChatOpen(false);
  const wasThere=!!state.room;
  ++state.token;
  if(state.channel){
    const channel=state.channel;state.channel=null;
    try{await db.removeChannel(channel);}catch(err){console.warn(err);}
  }
  player.pause();player.removeAttribute("src");player.load();
  state.sourcePath=null;state.revision=-1;state.room=null;
  $("localPlayBtn").hidden=true;$("loadingVideo").hidden=true;
  if(wasThere && state.mode==="together"){
    const {error}=await db.rpc("leave_shared_cinema");
    if(error)console.warn("Could not release seat:",error.message);
  }
}
async function updateSharedPlayback(path,seconds,playing){
  if(!state.room)return;
  const secondsSafe=Math.max(0,Math.min(864000,Number(seconds)||0));
  if(state.mode==="solo"){
    const updated={...state.room,library_path:path,
      position_seconds:secondsSafe,is_playing:!!playing,
      playback_updated_at:new Date().toISOString(),
      revision:state.room.revision+1};
    if(updated.library_path!==state.room.library_path)state.sourcePath=null;
    await applyRoom(updated);
    storeSoloProgress(true);
    return;
  }
  const roomId=state.room.id;
  const {error}=await db.rpc("control_watch_library",{
    p_room_id:roomId,p_object_path:path,p_position:secondsSafe,p_is_playing:Boolean(playing)
  });
  if(error){inform(error.message);return;}
  // Read-after-write is also a fallback for Realtime connection delays.
  const latest=await fetchRoom(roomId);
  if(state.room?.id===roomId)await applyRoom(latest);
}
async function selectMovie(movie){
  if(!state.room)return;
  if(state.mode==="solo"){await startSolo(movie);return;}
  if(state.room.library_path===movie.path)return;
  inform("End the screening and send a new movie invitation from your space.");
}
function updatePlayingTitle(){
  const movie=currentMovie();
  $("playingTitle").textContent=movie?.title||fileTitle(state.room?.library_path||"Our cinema");
  $("playerNote").hidden=!movie?.mkv;
  $("playerNote").textContent=movie?.mkv
    ?"This MKV may not play here. An H.264/AAC MP4 works best.":"";
  renderWatchShelf(state.movies);
}
async function applyRoom(incoming){
  if(!state.room || incoming?.id!==state.room.id)return;
  if(incoming.revision<state.revision)return;
  const playbackChanged=incoming.revision!==state.revision;
  const oldPath=state.room?.library_path;
  state.room=incoming;state.revision=incoming.revision;
  updatePlayingTitle();
  const path=incoming.library_path;
  $("playPauseBtn").disabled=!path;
  $("skipBackBtn").disabled=!path || state.skipBusy;
  $("skipForwardBtn").disabled=!path || state.skipBusy;
  $("seekBar").disabled=!path;
  updatePlayPauseIndicator(incoming.is_playing);
  if(playbackChanged)refreshPlayerControls();
  if(!path){
    player.pause();player.removeAttribute("src");player.load();
    state.sourcePath=null;
    $("playerEmpty").hidden=false;
    $("loadingVideo").hidden=true;
    return;
  }
  $("playerEmpty").hidden=true;
  if(path!==state.sourcePath){
    const token=++state.token;
    state.sourcePath=path;
    player.pause();player.removeAttribute("src");player.load();
    $("localPlayBtn").hidden=true;
    $("loadingVideo").hidden=false;
    const {data,error}=await db.storage.from(BUCKET).createSignedUrl(path,21600);
    if(token!==state.token || state.room?.library_path!==path)return;
    if(error||!data?.signedUrl){
      state.sourcePath=null;
      $("loadingVideo").hidden=true;
      inform(error?.message||"Couldn't load the movie.");
      return;
    }
    player.src=data.signedUrl;
    player.load();
    await attachSubtitles(path,token);
    if(token===state.token){
      if(player.readyState>=1)syncPlayback();
      else player.addEventListener("loadedmetadata",syncPlayback,{once:true});
    }
  }else if(oldPath===path && playbackChanged){
    // A new room revision represents a real playback command (play, pause, seek
    // or skip); honor it, including intentional backward seeks.
    // Repeated polling of an unchanged revision must not seek the movie backward.
    syncPlayback();
  }
}
async function attachSubtitles(path,token){
  for(const old of player.querySelectorAll("track"))old.remove();
  $("captionsBtn").hidden=true;
  updatePlayerIndicators();
  // Optional WebVTT sidecars in the same bucket, e.g. Film.en.vtt or Film.vtt.
  const base=path.replace(/\.(mp4|mkv|webm)$/i,"");
  const {data,error}=await db.storage.from(BUCKET).list("",{limit:100});
  if(error||token!==state.token)return;
  const tracks=(data||[]).filter(f=>f.id&&(f.name===base+".vtt"||f.name.startsWith(base+".")&&/\.vtt$/i.test(f.name))).slice(0,4);
  for(let i=0;i<tracks.length;i++){
    const f=tracks[i];
    const {data:signed,error:signError}=await db.storage.from(BUCKET).createSignedUrl(f.name,21600);
    if(signError || !signed?.signedUrl || token!==state.token)continue;
    const label=f.name.match(/\.([a-z]{2,3})\.vtt$/i)?.[1]||"English";
    const tr=document.createElement("track");tr.kind="subtitles";
    tr.label=label.toUpperCase();tr.srclang=/^[a-z]{2,3}$/i.test(label)?label.toLowerCase():"en";
    tr.src=signed.signedUrl;tr.default=i===0;
    tr.addEventListener("load",updatePlayerIndicators);
    player.append(tr);
  }
  $("captionsBtn").hidden=player.querySelectorAll("track").length===0;
  updatePlayerIndicators();
}
function syncPlayback({forwardOnly=false}={}){
  const room=state.room;
  if(!room?.library_path || !player.src || player.readyState<1)return;
  const target=wantedPosition(room);
  const duration=Number.isFinite(player.duration)?player.duration:0;
  const bounded=Math.max(0,Math.min(duration||864000,target));
  const drift=bounded-player.currentTime;
  // Explicit shared commands may seek in either direction; drift healing may
  // only catch up forward, and only when local playback is actually running.
  const shouldSeek=forwardOnly?drift>10:Math.abs(drift)>1.5;
  if(!state.scrubbing && !player.seeking && shouldSeek &&
     (!forwardOnly||(!player.paused && player.readyState>=3))){
    try{player.currentTime=bounded;}catch(err){console.warn(err);}
  }
  if(room.is_playing && (!duration || bounded<duration-.2)){
    const outcome=player.play();
    if(outcome?.catch)outcome.then(()=>$("localPlayBtn").hidden=true)
      .catch(()=>$("localPlayBtn").hidden=false);
  }else{player.pause();$("localPlayBtn").hidden=true;}
  updateClock();
}
function updateClock(){
  const length=Number.isFinite(player.duration)?player.duration:0;
  const position=Number.isFinite(player.currentTime)?player.currentTime:0;
  if(!state.scrubbing){
    $("seekBar").value=length?String(Math.max(0,Math.min(1000,position/length*1000))):"0";
    $("currentTime").textContent=formatTime(position);
  }
  $("duration").textContent=formatTime(length);
  $("seekBar").setAttribute("aria-valuetext",formatTime(position)+(length?" of "+formatTime(length):""));
}
// One signaling/presence channel spans the entire Together experience.
const CALL_TOPIC="lobby:00000000-0000-0000-0000-000000000001";
async function connectLobbyCall(){
  if(state.callChannel||state.callConnecting||!state.mode||!state.lobby?.joined||state.lobbyLeaving)return;
  state.callConnecting=true;
  const generation=++state.callGeneration;
  try{
    const {data:{session}}=await db.auth.getSession();
    if(!session?.access_token)throw Error("Guest session expired.");
    await db.realtime.setAuth(session.access_token);
    if(generation!==state.callGeneration||!state.mode||!state.lobby?.joined)return;
    const channel=db.channel(CALL_TOPIC,{config:{private:true,broadcast:{ack:true,self:false},presence:{key:state.user.id}}});
    state.callChannel=channel;
    cinemaCall.attach(channel);
    channel
      .on("broadcast",{event:"cinema-call-v1"},({payload})=>cinemaCall.onMessage(payload,channel))
      .on("broadcast",{event:"space-chat"},()=>{if(state.chatRoomId)loadNewChat(state.chatRoomId).catch(console.warn);})
      .on("broadcast",{event:"space-updated"},()=>pollLobby().catch(console.warn))
      .on("presence",{event:"sync"},()=>{
        if(state.callChannel!==channel)return;
        const partner=state.persona==="Kittu"?"Subbu":"Kittu";
        const present=Object.values(channel.presenceState()||{}).flat().some(p=>p.persona===partner);
        state.presenceKnown=true;state.presenceOnline=present;cinemaCall.setPartnerPresent(present);renderLobby();
      });
    channel.subscribe(async(status,error)=>{
      if(state.callChannel!==channel)return;
      if(status==="SUBSCRIBED"){
        cinemaCall.setReady(true);
        try{await channel.track({id:state.user.id,persona:state.persona});}catch(err){console.warn("Call presence:",err);}
      }else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED"){
        state.presenceKnown=false;cinemaCall.setReady(false);renderLobby();
        if(status==="CLOSED"){
          state.callChannel=null;
          db.removeChannel(channel).catch(console.warn);
        }
        console.warn("Call channel:",status,error?.message);
      }
    });
  }finally{if(generation===state.callGeneration)state.callConnecting=false;}
}
async function disconnectLobbyCall(){
  ++state.callGeneration;state.callConnecting=false;
  const channel=state.callChannel;state.callChannel=null;state.presenceKnown=false;state.presenceOnline=false;
  cinemaCall.detach();
  if(channel){try{await db.removeChannel(channel);}catch(err){console.warn("Call channel:",err);}}
}

async function subscribeCinema(id){
  const {data:{session}}=await db.auth.getSession();
  if(!session?.access_token)throw Error("Guest session expired.");
  await db.realtime.setAuth(session.access_token);
  const channel=db.channel("watch:"+id,{config:{private:true,presence:{key:state.user.id}}});
  channel
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"watch_rooms",filter:"id=eq."+id},
      ({new:incoming})=>applyRoom(incoming).catch(console.error))
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"watch_chat_messages",filter:"room_id=eq."+id},
      ()=>{if(state.chatRoomId===id)loadNewChat(id).catch(console.warn);})
    .on("presence",{event:"sync"},()=>{
      const found=new Map();
      Object.values(channel.presenceState()||{}).flat().forEach(p=>{if(p.persona)found.set(p.persona,p)});
      updatePresence([...found.keys()]);
    });
  state.channel=channel;
  channel.subscribe(async (status,error)=>{
    if(state.channel!==channel)return;
    if(status==="SUBSCRIBED"){
      await channel.track({id:state.user.id,persona:state.persona});
      $("connectionState").classList.add("connected");
      $("connectionText").textContent="In sync";
      try{await applyRoom(await fetchRoom(id));}catch(err){console.warn(err);}
      loadNewChat(id).catch(err=>console.warn("Chat refresh:",err));
    }else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED"){
      if(status==="CLOSED"){state.channel=null;db.removeChannel(channel).catch(console.warn);}
      $("connectionState").classList.remove("connected");
      $("connectionText").textContent="Reconnecting…";
      console.warn("Realtime:",error?.message);
    }
  });
}

// One chat per persistent room. History and incoming messages use the same RLS-protected table.
function updateChatPresence(online){
  const partner=state.persona==="Kittu"?"Subbu":state.persona==="Subbu"?"Kittu":"Your partner";
  $("spacePartnerName").textContent=partner;$("spacePartnerStatus").textContent=online?"Online":"Offline";$("spacePartnerStatus").classList.toggle("online",online);
  $("chatPartnerAvatar").textContent=partner.charAt(0);$("chatPartnerAvatar").classList.toggle("chat-avatar-kittu",partner==="Kittu");
  $("chatToggleBtn").dataset.awake=String(online);$("chatToggleBtn").title=partner+(online?" is online":" is offline");
  $("chatToggleBtn").setAttribute("aria-label",(state.chatOpen?"Collapse chat with ":"Open chat with ")+partner+(online?", online":", offline"));
}
function syncChatHost(){const host=document.fullscreenElement===$("theatre")?$("theatre"):$("chatRoot");if($("chatWidget").parentElement!==host)host.appendChild($("chatWidget"));}
function setChatOpen(open){
  state.chatOpen=!!open;
  $("chatPanel").hidden=!state.chatOpen;
  $("chatToggleBtn").setAttribute("aria-expanded",String(state.chatOpen));
  updateChatPresence(!!state.partnerOnline);
  if(state.chatOpen){
    state.chatUnread=0;
    updateUnread();
    const list=$("chatMessages");
    requestAnimationFrame(()=>{list.scrollTop=list.scrollHeight;});
  }
}
function updateUnread(){
  const pill=$("chatUnread");
  pill.hidden=!state.chatUnread;
  pill.textContent=state.chatUnread>99?"99+":String(state.chatUnread);
}
function resetChat(){
  state.chatSeenIds.clear();
  state.chatLastId=0;
  state.chatUnread=0;
  state.chatLoading=false;
  state.chatSending=false;
  $("chatInput").value="";
  $("chatSendBtn").disabled=false;
  $("chatMessages").replaceChildren();
  const empty=document.createElement("p");
  empty.className="chat-empty";
  empty.textContent="Say hello ♡";
  $("chatMessages").append(empty);
  updateUnread();
}
function appendChatMessage(message,{initial=false}={}){
  if(!message||message.room_id!==state.chatRoomId)return;
  const id=Number(message.id);
  if(!Number.isSafeInteger(id)||state.chatSeenIds.has(id))return;
  const list=$("chatMessages");
  const shouldScroll=list.scrollHeight-list.scrollTop-list.clientHeight<85;
  state.chatSeenIds.add(id);
  state.chatLastId=Math.max(state.chatLastId,id);
  list.querySelector(".chat-empty")?.remove();
  const mine=message.sender_user_id===state.user?.id;
  const item=document.createElement("div");
  item.className="chat-message "+(mine?"mine":"theirs");
  item.dataset.id=String(id);
  const label=document.createElement("span");
  label.className="chat-message-label";
  const time=new Date(message.created_at).toLocaleTimeString([],{
    hour:"numeric",minute:"2-digit"
  });
  label.textContent=(mine?"You":message.sender_persona||"Guest")+" · "+time;
  const bubble=document.createElement("div");
  bubble.className="chat-bubble";
  bubble.textContent=String(message.body||"");
  item.append(label,bubble);
  list.append(item);
  if(list.children.length>150){
    const oldest=list.firstElementChild;
    if(oldest?.dataset?.id)state.chatSeenIds.delete(Number(oldest.dataset.id));
    oldest?.remove();
  }
  if(!initial && !mine && (!state.chatOpen||!shouldScroll)){
    state.chatUnread++;
    updateUnread();
  }
  if(initial||shouldScroll){
    requestAnimationFrame(()=>{if(item.isConnected)list.scrollTop=list.scrollHeight;});
  }
}
async function loadChatHistory(roomId){
  if(state.chatRoomId!==roomId||state.chatLoading)return;
  state.chatLoading=true;const generation=state.chatGeneration;
  try{
    const {data,error}=await db.from("watch_chat_messages").select("id,room_id,sender_user_id,sender_persona,body,created_at").eq("room_id",roomId).order("id",{ascending:false}).limit(100);
    if(error)throw error;
    if(state.chatRoomId!==roomId||generation!==state.chatGeneration)return;
    for(const message of (data||[]).reverse())appendChatMessage(message,{initial:true});
    state.chatReady=true;
  }finally{if(generation===state.chatGeneration)state.chatLoading=false;}
}
async function loadNewChat(roomId){
  if(state.chatRoomId!==roomId||state.chatLoading||!state.chatReady)return;
  state.chatLoading=true;const generation=state.chatGeneration;
  try{
    const {data,error}=await db.from("watch_chat_messages").select("id,room_id,sender_user_id,sender_persona,body,created_at").eq("room_id",roomId).gt("id",state.chatLastId).order("id",{ascending:true}).limit(100);
    if(error)throw error;
    if(state.chatRoomId!==roomId||generation!==state.chatGeneration)return;
    for(const message of data||[])appendChatMessage(message);
  }finally{if(generation===state.chatGeneration)state.chatLoading=false;}
}
async function sendChatMessage(event){
  event.preventDefault();if(state.chatSending||!state.chatRoomId)return;
  const roomId=state.chatRoomId,message=$("chatInput").value.trim();if(!message||message.length>500)return;
  state.chatSending=true;$("chatSendBtn").disabled=true;
  try{
    const {error}=await db.rpc("send_cinema_chat",{p_room_id:roomId,p_message:message});
    if(error)throw error;
    if(state.chatRoomId===roomId){$("chatInput").value="";spaceHint("space-chat");await loadNewChat(roomId);$("chatInput").focus();}
  }catch(err){inform(err?.message||"Couldn't send message.");}finally{state.chatSending=false;$("chatSendBtn").disabled=false;}
}
async function skipSeconds(delta){
  if(state.skipBusy||!state.room?.library_path)return;
  if(state.mode==="solo"){
    const at=player.readyState>=1?player.currentTime:wantedPosition(state.room);
    const limit=Number.isFinite(player.duration)&&player.duration>0?player.duration:864000;
    const next=Math.max(0,Math.min(limit,at+delta));
    await updateSharedPlayback(state.room.library_path,next,state.room.is_playing);
    return;
  }
  const roomId=state.room.id;
  state.skipBusy=true;
  $("skipBackBtn").disabled=true;
  $("skipForwardBtn").disabled=true;
  try{
    const duration=Number.isFinite(player.duration)&&player.duration>0
      ? player.duration : null;
    const {error}=await db.rpc("skip_cinema_seconds",{
      p_delta:delta,p_duration:duration
    });
    if(error)throw error;
    const fresh=await fetchRoom(roomId);
    if(state.room?.id===roomId)await applyRoom(fresh);
  }catch(err){inform(err?.message||"Couldn't move playback.");}
  finally{
    state.skipBusy=false;
    const enabled=!!state.room?.library_path;
    $("skipBackBtn").disabled=!enabled;
    $("skipForwardBtn").disabled=!enabled;
  }
}

async function keepWatching(){
  if(state.mode!=="together"||!state.room||state.heartbeat)return;
  state.heartbeat=true;
  try{
    const {data:alive,error}=await db.rpc("keep_watch_seat",{p_room_id:state.room.id});
    if(error)throw error;
    if(!alive){
      const {error:rejoinError}=await db.rpc("enter_shared_cinema");
      if(rejoinError)throw rejoinError;
    }
    if(!state.channel&&state.room)subscribeCinema(state.room.id).catch(console.warn);
  }catch(err){
    // The next heartbeat retries without navigating or unloading the movie.
    console.warn("Watch heartbeat:",err?.message||err);
    $("connectionState").classList.remove("connected");
    $("connectionText").textContent="Reconnecting…";
  }finally{state.heartbeat=false;}
}
async function updatePresenceFromStatus(){
  if(!state.user)return;
  try{await readStatus();}catch(err){console.warn(err);}
}
function bindEvents(){
  cinemaCall.bind();
  $("chooseKittu").addEventListener("click",()=>choosePersona("Kittu"));
  $("chooseSubbu").addEventListener("click",()=>choosePersona("Subbu"));
  $("pinBackBtn").addEventListener("click",backToProfiles);
  $("pinForm").addEventListener("submit",submitPin);
  $("pinInput").addEventListener("input",()=>{
    $("pinInput").value=$("pinInput").value.replace(/\D/g,"").slice(0,4);
    $("entryMessage").textContent="";
  });
  $("switchProfileBtn").addEventListener("click",switchProfile);
  $("soloModeBtn").addEventListener("click",()=>showHome().catch(err=>inform(err.message)));
  $("togetherModeBtn").addEventListener("click",()=>enterLobby().catch(err=>inform(err.message)));
  $("callModeBtn").addEventListener("click",()=>enterLobby({openCall:true}).catch(err=>inform(err.message)));
  $("soloBackBtn").addEventListener("click",()=>returnToChoices().catch(err=>inform(err.message)));
  document.addEventListener("fullscreenchange",syncChatHost);
  $("spaceRefreshBtn").addEventListener("click",async()=>{await refreshMovies();renderLobby();});
  $("spaceMovieSearch").addEventListener("input",renderLobby);
  const inviteAction=action=>{const l=state.lobby;if(!l)return;const own=state.persona==="Kittu"?l.kittu_pick:l.subbu_pick;const other=state.persona==="Kittu"?l.subbu_pick:l.kittu_pick;chooseLobbyMovie(action,action==="cancel"?own:other);};
  $("spaceInviteAccept").addEventListener("click",()=>inviteAction("accept"));
  $("spaceInviteDecline").addEventListener("click",()=>inviteAction("decline"));
  $("spaceInviteCancel").addEventListener("click",()=>inviteAction("cancel"));
  $("watchTogetherBtn").addEventListener("click",()=>{
    if(state.movies[0])startSolo(state.movies[0]).catch(err=>inform(err.message));
  });
  $("backHomeBtn").addEventListener("click",async()=>{
    try{
      await returnToChoices();
    }catch(err){inform(err?.message||"Couldn't leave screening.");}
  });
  $("refreshLibraryBtn").addEventListener("click",refreshMovies);
  $("refreshWatchBtn").addEventListener("click",refreshMovies);
  $("chatToggleBtn").addEventListener("click",()=>{
    setChatOpen(!state.chatOpen);
    if(!state.chatOpen)$("chatToggleBtn").focus();
  });
  $("chatCloseBtn").addEventListener("click",()=>setChatOpen(false));
  $("chatForm").addEventListener("submit",sendChatMessage);
  $("chatMessages").addEventListener("scroll",()=>{
    const list=$("chatMessages");
    if(state.chatOpen && list.scrollHeight-list.scrollTop-list.clientHeight<45){
      state.chatUnread=0;
      updateUnread();
    }
  });
  $("skipBackBtn").addEventListener("click",()=>skipSeconds(-10));
  $("skipForwardBtn").addEventListener("click",()=>skipSeconds(10));
  $("playPauseBtn").addEventListener("click",()=>{
    const r=state.room;
    if(!r?.library_path)return;
    if(!r.is_playing)player.play().catch(()=>{});
    const position=player.readyState>=1?player.currentTime:wantedPosition(r);
    updateSharedPlayback(r.library_path,position,!r.is_playing).catch(console.error);
  });
  $("localPlayBtn").addEventListener("click",()=>{
    revealPlayerControls();
    player.play().then(()=>{
      $("localPlayBtn").hidden=true;
      refreshPlayerControls();
    }).catch(()=>inform("Tap Play again once the movie is ready."));
  });
  $("seekBar").addEventListener("input",e=>{
    state.scrubbing=true;
    revealPlayerControls();
    const d=Number.isFinite(player.duration)?player.duration:0;
    $("currentTime").textContent=formatTime(d*Number(e.target.value)/1000);
  });
  $("seekBar").addEventListener("change",e=>{
    const d=Number.isFinite(player.duration)?player.duration:0;
    const pos=d*Number(e.target.value)/1000;
    state.scrubbing=false;
    refreshPlayerControls();
    if(state.room?.library_path){
      if(player.readyState>=1)player.currentTime=pos;
      updateSharedPlayback(state.room.library_path,pos,state.room.is_playing).catch(console.error);
    }
  });
  $("captionsBtn").addEventListener("click",()=>{
    const textTracks=Array.from(player.textTracks||[]).filter(t=>t.kind==="subtitles"||t.kind==="captions");
    if(!textTracks.length)return;
    const turningOn=textTracks.every(t=>t.mode!=="showing");
    for(const t of textTracks)t.mode=turningOn?"showing":"disabled";
    updatePlayerIndicators();
    revealPlayerControls();
  });
  $("muteBtn").addEventListener("click",()=>{
    if(player.muted || player.volume===0){
      if(player.volume===0)player.volume=1;
      player.muted=false;
    }else player.muted=true;
    updatePlayerIndicators();
    revealPlayerControls();
  });
  $("fullscreenBtn").addEventListener("click",()=>{
    revealPlayerControls();const theatre=$("theatre");
    const expand=()=>{theatre.classList.add("theatre-expanded");updatePlayerIndicators();};
    if(theatre.classList.contains("theatre-expanded")){theatre.classList.remove("theatre-expanded");updatePlayerIndicators();}
    else if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    else if(theatre.requestFullscreen)theatre.requestFullscreen().catch(()=>expand());
    else if(state.lobby?.joined||state.mode==="together")expand();
    else if(player.webkitEnterFullscreen)player.webkitEnterFullscreen();
    else expand();
  });
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&$("theatre").classList.contains("theatre-expanded")){$("theatre").classList.remove("theatre-expanded");updatePlayerIndicators();}});
  if(!document.pictureInPictureEnabled || !player.requestPictureInPicture)$("pipBtn").hidden=true;
  $("pipBtn").addEventListener("click",async()=>{
    revealPlayerControls();
    try{
      if(document.pictureInPictureElement)await document.exitPictureInPicture();
      else await player.requestPictureInPicture();
    }catch(err){inform("Picture-in-picture isn't available here.");}
  });
  const shell=$("playerShell"),controlBar=$("playerControls");
  shell.addEventListener("pointermove",event=>{
    if(event.pointerType==="mouse"||event.pointerType==="pen")revealPlayerControls();
  });
  shell.addEventListener("pointerdown",event=>{
    keyboardNavigation=false;
    keyboardFocusControls=false;
    const insideControls=!!event.target.closest?.("#playerControls");
    if(insideControls){
      revealPlayerControls();
      return;
    }
    if(event.pointerType==="touch"||event.pointerType==="pen"){
      if(shell.classList.contains("controls-visible")&&!playerControlsPinned()){
        clearPlayerControlsTimer();
        shell.classList.remove("controls-visible");
      }else revealPlayerControls();
    }else revealPlayerControls();
  });
  controlBar.addEventListener("pointerdown",()=>{
    controlsPointerDown=true;
    revealPlayerControls();
  });
  const releaseControls=()=>{
    controlsPointerDown=false;
    refreshPlayerControls();
  };
  controlBar.addEventListener("pointerup",releaseControls);
  controlBar.addEventListener("pointercancel",releaseControls);
  // Release a captured pointer that is lifted outside of the control bar.
  document.addEventListener("pointerup",()=>{
    if(controlsPointerDown)releaseControls();
  });
  document.addEventListener("keydown",event=>{
    if(event.key==="Tab"||event.key.startsWith("Arrow"))keyboardNavigation=true;
  });
  controlBar.addEventListener("focusin",()=>{
    if(keyboardNavigation){
      keyboardFocusControls=true;
      revealPlayerControls();
    }
  });
  controlBar.addEventListener("focusout",event=>{
    if(!controlBar.contains(event.relatedTarget)){
      keyboardFocusControls=false;
      refreshPlayerControls();
    }
  });
  controlBar.addEventListener("keydown",event=>{
    if(event.key==="Escape"){
      keyboardFocusControls=false;
      event.target.blur?.();
      refreshPlayerControls();
    }
  });
  player.addEventListener("volumechange",updatePlayerIndicators);
  if(player.textTracks?.addEventListener)
    player.textTracks.addEventListener("change",updatePlayerIndicators);
  player.addEventListener("enterpictureinpicture",updatePlayerIndicators);
  player.addEventListener("leavepictureinpicture",updatePlayerIndicators);
  document.addEventListener("fullscreenchange",()=>{
    updatePlayerIndicators();
    refreshPlayerControls();
  });
  player.addEventListener("webkitbeginfullscreen",updatePlayerIndicators);
  player.addEventListener("webkitendfullscreen",updatePlayerIndicators);
  player.addEventListener("play",refreshPlayerControls);
  player.addEventListener("pause",()=>{
    refreshPlayerControls();
    storeSoloProgress(true);
  });
  player.addEventListener("seeking",refreshPlayerControls);
  player.addEventListener("timeupdate",()=>{
    updateClock();
    storeSoloProgress();
  });
  player.addEventListener("loadedmetadata",()=>{$("loadingVideo").hidden=true;syncPlayback();refreshPlayerControls();});
  player.addEventListener("canplay",()=>{$("loadingVideo").hidden=true;refreshPlayerControls();});
  player.addEventListener("waiting",()=>{if(state.room?.is_playing){$("loadingVideo").hidden=false;refreshPlayerControls();}});
  player.addEventListener("playing",()=>{$("loadingVideo").hidden=true;refreshPlayerControls();});
  player.addEventListener("error",()=>{
    if(!player.getAttribute("src"))return;
    $("loadingVideo").hidden=true;
    refreshPlayerControls();
    const movie=currentMovie();
    $("playerNote").hidden=false;
    $("playerNote").textContent=movie?.mkv
      ?"This MKV isn't supported by your browser. Use an H.264/AAC MP4."
      :"This file couldn't play. Try an H.264/AAC MP4.";
  });
  player.addEventListener("ended",()=>{
    refreshPlayerControls();
    storeSoloProgress(true);
    if(state.room?.library_path && state.room.is_playing)
      updateSharedPlayback(state.room.library_path,player.duration||0,false).catch(console.error);
  });
  setInterval(()=>{
    if(!$("watchView").hidden&&state.mode==="together")keepWatching();
    if(state.mode&&(!$("lobbyView").hidden||!$("watchView").hidden||!$("homeView").hidden))
      pollLobby(true).catch(console.warn);
  },20000);
  setInterval(()=>{
    if(state.mode&&(!$("lobbyView").hidden||!$("watchView").hidden||!$("homeView").hidden))
      pollLobby(false).catch(console.warn);
  },4000);
  setInterval(()=>{
    if(state.chatRoomId&&state.mode)loadNewChat(state.chatRoomId).catch(err=>console.warn("Chat reconnect:",err));
  },3000);
  setInterval(()=>{if(state.lobby?.joined&&!$("lobbyView").hidden&&document.visibilityState==="visible")refreshMovies({quiet:true}).catch(console.warn);},45000);
  setInterval(async()=>{
    if(state.mode==="together"&&!$("watchView").hidden && state.room){
      try{
        const room=await fetchRoom(state.room.id);
        if(state.room?.id===room.id)await applyRoom(room);
        // Network buffering can stop local video time while room time advances.
        // Only catch UP when well behind, after playback has resumed; never
        // rewind an already-playing movie because of routine polling/clock skew.
        if(state.room?.is_playing && player.readyState>=3 &&
           !player.paused && !player.seeking && !state.scrubbing &&
           wantedPosition(state.room)-player.currentTime>10){
          syncPlayback({forwardOnly:true});
        }
      }catch(err){console.warn("Cinema check:",err);}
    }
  },7000);
  window.addEventListener("online",()=>{
    if(state.mode){pollLobby(true).catch(console.warn);keepWatching().catch(console.warn);}
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.visibilityState==="visible"&&state.mode){
      if(!$("lobbyView").hidden)refreshMovies({quiet:true}).catch(console.warn);
      if(!$("watchView").hidden)keepWatching().catch(console.error);
      pollLobby(true).catch(console.error);
    }
    if(document.visibilityState==="hidden")storeSoloProgress(true);
  });
  db.auth.onAuthStateChange(event=>{
    if(event==="SIGNED_OUT" && state.user){
      disconnectLobbyCall().catch(console.warn);
      state.user=null;state.persona=null;state.room=null;show("loginView");
    }
  });
}
async function boot(){
  bindEvents();
  show("loadingView");
  const {data:{user},error}=await db.auth.getUser();
  if(error&&error.name!=="AuthSessionMissingError")console.warn(error.message);
  if(!user){show("loginView");return;}
  const {data:alias,error:aliasError}=await db.from("watch_aliases")
    .select("persona").eq("user_id",user.id).maybeSingle();
  if(aliasError)console.warn(aliasError.message);
  if(!alias?.persona){show("loginView");return;}
  const {error:verificationError}=await db.rpc("get_cinema_status");
  if(verificationError){show("loginView");return;}
  state.user=user;state.persona=alias.persona;
  let intent="",soloPath="";
  try{
    intent=sessionStorage.getItem("cinema-intent")||"";
    soloPath=sessionStorage.getItem("cinema-solo-path")||"";
  }catch(_){}
  if(intent==="solo"){
    await enterLobby({stayInSpace:true});
    const movie=state.movies.find(m=>m.path===soloPath);
    if(movie&&!state.lobby?.selected_path)await startSolo(movie);
    else if(state.lobby?.selected_path)await receiveLobby(state.lobby);
  }else await enterLobby();
}
boot().catch(err=>{
  console.warn("Cinema startup:",err);
  inform(err?.message||"Something went wrong.");
  if(state.user)enterLobby().catch(console.warn);
  else show("loginView");
});
