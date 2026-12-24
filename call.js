// Private, opt-in WebRTC calls; the movie player is never used as a media source.
export function createCinemaCall({getIdentity,notify,iceServers,onCallOpen=()=>{}}){
  const $=id=>document.getElementById(id);
  const el={panel:$("callPanel"),body:$("callBody"),open:$("callOpen"),status:$("callStatus"),
    invite:$("callInvite"),incoming:$("callIncoming"),actions:$("callActions"),chatVideo:$("chatVideoBtn"),chatVoice:$("chatVoiceBtn"),chatActive:$("chatActiveCallBtn"),watchLayout:$("watchLayout"),
    remote:$("callRemote"),audio:$("callRemoteAudio"),local:$("callLocal"),video:$("callVideo"),voice:$("callVoice"),
    accept:$("callAccept"),decline:$("callDecline"),end:$("callEnd"),mic:$("callMic"),
    camera:$("callCamera"),min:$("callMin"),move:$("callMove"),quality:$("callQuality"),
    volume:$("callVolume"),resume:$("callAudioResume"),layoutToggle:$("callLayoutToggle"),split:$("splitLayoutBtn"),floating:$("floatingLayoutBtn"),theatre:$("theatre"),localTile:$("callLocalTile"),remoteTile:$("callRemoteTile"),localName:$("callLocalName"),remoteName:$("callRemoteName"),localAvatar:$("callLocalAvatar"),remoteAvatar:$("callRemoteAvatar"),localState:$("callLocalState"),remoteState:$("callRemoteState"),micLabel:$("callMicLabel"),cameraLabel:$("callCameraLabel"),endLabel:$("callEndLabel")};
  let channel=null,ready=false,partnerPresent=false,lobbyPresent=false,c=null,collapsed=false,queue=Promise.resolve(),qualityTimer=null;
  let layout="split";try{if(localStorage.getItem("cinema-call-layout")==="floating")layout="floating";}catch(_){}
  function setLayout(value){layout=value;try{localStorage.setItem("cinema-call-layout",value);}catch(_){}open();}
  function renderLayout(){
    const effective=layout==="split"&&!el.panel.hidden&&!collapsed?"split":"floating";
    el.theatre.dataset.callLayout=effective;
    el.split.setAttribute("aria-pressed",String(layout==="split"));el.floating.setAttribute("aria-pressed",String(layout==="floating"));
    el.layoutToggle.textContent=layout==="split"?"Floating":"Split";
    el.layoutToggle.setAttribute("aria-label",layout==="split"?"Switch to floating call":"Switch to split call");
  }
  const other=()=>getIdentity().persona==="Kittu"?"Subbu":"Kittu";
  const supported=()=>!!(window.RTCPeerConnection&&navigator.mediaDevices?.getUserMedia);
  const peerAvailable=()=>partnerPresent||lobbyPresent;
  function render(){
    el.open.disabled=!supported();el.open.hidden=!c;el.watchLayout.hidden=!c;
    const canCall=ready&&peerAvailable()&&supported();
    el.chatVideo.disabled=!canCall;el.chatVoice.disabled=!canCall;el.chatVideo.hidden=!!c;el.chatVoice.hidden=!!c;el.chatActive.hidden=!c;
    el.video.disabled=!ready||!peerAvailable()||!supported();
    el.voice.disabled=!ready||!peerAvailable()||!supported();
    el.open.title=supported()?(ready?"Video or voice call":"Connecting to the private room"):"Calls are unavailable in this browser";
    el.invite.hidden=!!c;
    el.incoming.hidden=c?.phase!=="incoming";
    el.actions.hidden=!c||c.phase==="incoming";
    el.camera.hidden=!c?.video;
    el.camera.disabled=!c?.videoSender||!!c?.cameraBusy;
    el.mic.disabled=!c?.stream;
    el.micLabel.textContent=c?.muted?"Unmute":"Mute";
    el.mic.setAttribute("aria-pressed",String(!!c?.muted));
    el.cameraLabel.textContent=c?.cameraOff?"Camera on":"Camera off";
    el.camera.setAttribute("aria-pressed",String(!!c?.cameraOff));
    el.endLabel.textContent=c?.phase==="ringing"?"Cancel":"End";
    el.panel.classList.toggle("call-minimized",collapsed);
    el.body.hidden=collapsed;
    el.min.textContent=collapsed?"Expand":"Minimize";
    el.panel.classList.toggle("call-voice",!c?.video);
    el.panel.classList.toggle("call-idle",!c||c.phase==="incoming"||c.phase==="ringing");
    el.panel.classList.toggle("call-active",!!c&&["connecting","connected"].includes(c.phase));
    el.open.classList.toggle("active",!!c);
    const person=getIdentity().persona||"You", partner=other();
    const localOn=!!(c?.video&&!c.cameraOff&&c.stream?.getVideoTracks().some(t=>t.readyState!=="ended"));
    const remoteOn=!!(c?.video&&!c.remoteCameraOff&&el.remote.srcObject?.getVideoTracks().some(t=>t.readyState!=="ended"&&!t.muted));
    el.localTile.classList.toggle("has-camera",localOn);el.remoteTile.classList.toggle("has-camera",remoteOn);
    el.localName.textContent=person+" (you)";el.remoteName.textContent=partner;
    el.localAvatar.textContent=person.charAt(0);el.remoteAvatar.textContent=partner.charAt(0);
    el.localState.textContent=localOn?(c?.muted?"Muted":""):"Camera off"+(c?.muted?" · Muted":"");
    el.remoteState.textContent=remoteOn?"":peerAvailable()?"Camera off":"Not here yet";
    renderLayout();
  }
  function status(s){el.status.textContent=s;}
  // Only a previously connected, explicitly accepted call may be restored in this tab.
  const resumeKey="cinema-call-resume-v1",resumeTTL=300000;
  function remember(call){
    if(!call?.resumable||!getIdentity().persona)return;
    try{sessionStorage.setItem(resumeKey,JSON.stringify({id:call.id,persona:getIdentity().persona,userId:getIdentity().userId,video:call.video,muted:call.muted,cameraOff:call.cameraOff,at:Date.now()}));}catch(_){}
  }
  function forget(){try{sessionStorage.removeItem(resumeKey);}catch(_){}}
  function saved(){
    try{
      const s=JSON.parse(sessionStorage.getItem(resumeKey)||"null");
      if(s&&s.persona===getIdentity().persona&&s.userId===getIdentity().userId&&Date.now()-s.at<resumeTTL&&/^[0-9a-f-]{36}$/i.test(s.id))return s;
    }catch(_){}forget();return null;
  }
  function stopResume(call){clearInterval(call.resumeTimer);clearTimeout(call.restartTimer);call.resumeTimer=null;call.restartTimer=null;}
  function resetPeer(call){
    clearTimeout(call.disconnectTimer);clearInterval(qualityTimer);qualityTimer=null;
    const old=call.pc;call.pc=null;call.videoSender=null;call.pending=[];old?.close();
    el.remote.srcObject=null;el.audio.srcObject=null;el.quality.textContent="";
  }
  function retireAttempt(call){
    if(!call.attempt)return;
    call.retiredAttempts??=new Set();call.retiredAttempts.add(call.attempt);
    if(call.retiredAttempts.size>20)call.retiredAttempts.delete(call.retiredAttempts.values().next().value);
  }
  function recoveryWatchdog(call){
    clearTimeout(call.restartTimer);
    call.restartTimer=setTimeout(()=>{
      if(c===call&&call.recovering&&call.pc?.connectionState!=="connected"){
        if(call.mediaPending&&Date.now()<call.recoveryDeadline)recoveryWatchdog(call);else beginRecovery(call);
      }
    },15000);
  }
  function beginRecovery(call){
    if(c!==call||!call.resumable)return;
    call.recoveryDeadline??=Date.now()+resumeTTL;
    const remaining=call.recoveryDeadline-Date.now();
    if(remaining<=0){end("Could not reconnect. Start another call.");return;}
    stopResume(call);retireAttempt(call);resetPeer(call);
    call.attempt=crypto.randomUUID();call.resumeRole="initiator";call.resumeAccepted=false;call.recovering=true;
    remember(call);open();setPhase(call,"connecting","Reconnecting previous call…");arm(call,remaining);
    const request=()=>{if(c===call&&call.recovering&&call.resumeRole==="initiator"&&!call.resumeAccepted&&ready)signal(call,"resume").catch(()=>{});};
    request();call.resumeTimer=setInterval(request,2000);recoveryWatchdog(call);
  }
  function initiateRecovery(){
    if(c||!ready||!supported())return;
    const s=saved();if(!s)return;
    const call=newCall(s.id,s.video===true,"connecting");c=call;
    call.resumable=true;call.muted=s.muted===true;call.cameraOff=s.cameraOff===true;
    beginRecovery(call);
  }
  async function prepareRecovery(call){
    const attempt=call.attempt;
    if(!call.stream||!call.stream.getAudioTracks().some(t=>t.readyState!=="ended")||(call.video&&!call.cameraOff&&!call.stream.getVideoTracks().some(t=>t.readyState!=="ended"))){
      call.stream?.getTracks().forEach(t=>t.stop());
      if(!await media(call))return false;
    }
    if(c!==call||call.attempt!==attempt)return false;
    if(!call.pc)peer(call);
    return true;
  }
  function open(){el.panel.hidden=false;collapsed=false;render();if(!c)status(!ready?"Connecting to the private room…":!peerAvailable()?"Waiting for "+other()+" to join…":"Call "+other());}
  function setPhase(call,phase,message){if(c!==call)return;call.phase=phase;status(message);render();}
  function clearCall(){
    const old=c;c=null;el.panel.hidden=true;collapsed=false;forget();clearInterval(qualityTimer);qualityTimer=null;
    if(old){stopResume(old);clearTimeout(old.timeout);clearTimeout(old.disconnectTimer);clearTimeout(old.presenceTimer);
      old.pc?.close();old.stream?.getTracks().forEach(t=>t.stop());}
    el.local.srcObject=null;el.remote.srcObject=null;el.audio.srcObject=null;el.resume.hidden=true;
    el.quality.textContent="";render();
  }
  function signal(call,type,extra={}){
    if(!channel||!ready)return Promise.reject(Error("Call signaling is disconnected."));
    const ch=channel;
    const payload={id:call.id,type,from:getIdentity().persona,to:other(),...(call.attempt?{attempt:call.attempt}:{}),...extra};
    return ch.send({type:"broadcast",event:"cinema-call-v1",payload}).then(result=>{
      if(result!=="ok")throw Error("Call signal was not delivered.");
    });
  }
  function end(message="Call ended",send=true){
    const old=c;
    if(send&&old&&ready)signal(old,"end").catch(()=>{});
    clearCall();status(message);if(old)notify(message);
  }
  function arm(call,ms=45000){
    clearTimeout(call.timeout);
    call.timeout=setTimeout(()=>{if(c===call)end("Call timed out. Try again.");},ms);
  }
  function newCall(id,video,phase){return {id,video,phase,stream:null,pc:null,
    pending:[],muted:false,cameraOff:false,cameraBusy:false,videoSender:null,timeout:null,disconnectTimer:null};}
  async function media(call){
    if(!supported())throw Error("This browser does not support camera or microphone access.");
    const attempt=call.attempt;call.mediaPending=true;
    let stream;try{stream=await navigator.mediaDevices.getUserMedia({
      audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},
      video:call.video&&!call.cameraOff?{width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30},facingMode:"user"}:false
    });}finally{call.mediaPending=false;}
    if(c!==call||call.attempt!==attempt){stream.getTracks().forEach(t=>t.stop());return false;}
    call.stream=stream;stream.getAudioTracks().forEach(t=>t.enabled=!call.muted);el.local.srcObject=stream;render();return true;
  }
  async function applyQuality(pc){
    for(const sender of pc.getSenders()){
      if(sender.track?.kind!=="video")continue;
      try{
        sender.track.contentHint="motion";
        const p=sender.getParameters();
        if(!p.encodings?.length)continue;
        p.encodings[0].maxBitrate=3500000;
        p.encodings[0].maxFramerate=30;
        p.degradationPreference="balanced";
        await sender.setParameters(p);
      }catch(_){/* Browser still uses its adaptive defaults. */}
    }
  }
  function monitor(call){
    clearInterval(qualityTimer);
    qualityTimer=setInterval(async()=>{
      if(c!==call||!call.pc)return;
      try{
        remember(call);const stats=await call.pc.getStats();
        if(c!==call)return;
        let width=0,height=0,fps=0;
        stats.forEach(r=>{if(r.type==="inbound-rtp"&&(r.kind==="video"||r.mediaType==="video")&&r.frameHeight){
          if(r.frameHeight>height){width=r.frameWidth;height=r.frameHeight;fps=r.framesPerSecond||0;}
        }});
        el.quality.textContent=height?height+"p"+(fps?" · "+Math.round(fps)+" fps":""):(call.video?"Adaptive quality":"Voice");
        el.quality.title=width?width+" × "+height+" received":"";
      }catch(_){}
    },2500);
  }
  function peer(call){
    const pc=new RTCPeerConnection({iceServers});
    call.pc=pc;
    for(const track of call.stream.getTracks()){
      const sender=pc.addTrack(track,call.stream);
      if(track.kind==="video")call.videoSender=sender;
    }
    if(call.video&&!call.videoSender)call.videoSender=pc.addTransceiver("video",{direction:"sendrecv"}).sender;
    pc.onicecandidate=e=>{
      if(c===call&&call.pc===pc&&e.candidate)signal(call,"ice",{candidate:e.candidate.toJSON()}).catch(()=>{});
    };
    pc.ontrack=e=>{
      if(c!==call||call.pc!==pc)return;
      // Audio lives outside the movable video dock; navigation cannot reparent it.
      let stream=el.remote.srcObject;
      if(!stream){stream=new MediaStream();el.remote.srcObject=stream;el.audio.srcObject=stream;}
      for(const track of [...(e.streams[0]?.getTracks()||[]),e.track].filter(Boolean)){
        if(!stream.getTracks().some(t=>t===track||t.id&&t.id===track.id))stream.addTrack(track);
      }
      if(e.track?.kind==="video"){e.track.addEventListener("mute",render);e.track.addEventListener("unmute",render);e.track.addEventListener("ended",render);}
      render();playRemote();
    };
    pc.onconnectionstatechange=()=>{
      if(c!==call||call.pc!==pc)return;
      if(pc.connectionState==="connected"){
        clearTimeout(call.timeout);clearTimeout(call.disconnectTimer);
        call.resumable=true;call.recovering=false;call.recoveryDeadline=null;stopResume(call);remember(call);
        setPhase(call,"connected","Connected");monitor(call);
      }else if(pc.connectionState==="disconnected"||pc.connectionState==="failed"){
        status("Reconnecting call…");clearTimeout(call.disconnectTimer);
        call.disconnectTimer=setTimeout(()=>{if(c===call&&call.pc===pc&&pc.connectionState!=="connected"){if(call.resumable)beginRecovery(call);else end("Connection lost. Call again.");}},pc.connectionState==="failed"?1500:7000);
      }
    };
    return pc;
  }
  async function flush(call){
    if(!call.pc?.remoteDescription)return;
    while(c===call&&call.pending.length){
      try{await call.pc.addIceCandidate(call.pending.shift());}catch(_){}
    }
  }
  async function fail(call,error){
    if(c!==call)return;
    if(call.resumable&&call.recovering&&!["NotAllowedError","NotFoundError","NotReadableError","SecurityError"].includes(error?.name)){status("Reconnecting call…");recoveryWatchdog(call);return;}
    const message=error?.name==="NotAllowedError"?"Allow camera and microphone access, then try again.":error?.name==="NotFoundError"?"Camera or microphone not found. Try voice call.":error?.message||"Unable to connect call.";
    end(message);
  }
  async function start(video){
    if(c||!ready||!peerAvailable())return;
    const call=newCall(crypto.randomUUID(),video,"ringing");c=call;
    open();setPhase(call,"ringing","Calling "+other()+"…");arm(call);
    try{await signal(call,"invite",{video});}catch(e){fail(call,e);}
  }
  async function accept(){
    const call=c;if(call?.phase!=="incoming")return;
    setPhase(call,"connecting","Waiting for media permission…");arm(call,60000);
    try{
      if(!await media(call))return;
      peer(call);status("Connecting…");await signal(call,"accept");
    }catch(e){fail(call,e);}
  }
  async function receive(p){
    if(!ready||!p||p.from!==other()||p.to!==getIdentity().persona||
      typeof p.id!=="string"||!/^[0-9a-f-]{36}$/i.test(p.id))return;
    if(p.type==="invite"){
      if(c){
        // Simultaneous calls: deterministically keep the lower call ID.
        if(c.phase==="ringing"&&p.id<c.id)clearCall();
        else {if(c.id!==p.id)signal({id:p.id},"busy").catch(()=>{});return;}
      }
      c=newCall(p.id,p.video===true,"incoming");onCallOpen();open();
      status(other()+" is calling · "+(c.video?"Video":"Voice"));arm(c);return;
    }
    // Re-establish the original accepted call using a fresh negotiation generation.
    if(p.type==="resume"){
      if(!p.attempt||!/^[0-9a-f-]{36}$/i.test(p.attempt))return;
      if(!c)initiateRecovery();
      const call=c;if(!call||!call.resumable||p.id!==call.id)return;
      if(call.retiredAttempts?.has(p.attempt))return;
      if(call.attempt===p.attempt){
        if(call.recovering&&call.resumeRole==="responder"&&call.pc)signal(call,"resume-ready").catch(()=>{});
        return;
      }
      if(call.recovering&&call.resumeRole==="initiator"&&call.attempt<p.attempt){signal(call,"resume").catch(()=>{});return;}
      stopResume(call);retireAttempt(call);resetPeer(call);call.attempt=p.attempt;call.resumeRole="responder";
      call.recovering=true;call.resumeAccepted=true;call.recoveryDeadline??=Date.now()+resumeTTL;
      const remaining=call.recoveryDeadline-Date.now();if(remaining<=0){end("Could not reconnect. Start another call.");return;}
      setPhase(call,"connecting","Reconnecting previous call…");arm(call,remaining);recoveryWatchdog(call);
      try{
        if(!await prepareRecovery(call))return;
        await signal(call,"resume-ready");await signal(call,"camera-state",{off:call.cameraOff}).catch(()=>{});
      }catch(e){fail(call,e);}return;
    }
    const call=c;if(!call||p.id!==call.id)return;
    if(p.type==="end"){end("Call ended",false);return;}
    if((p.attempt||null)!==(call.attempt||null))return;
    try{
      if(p.type==="resume-ready"&&call.recovering&&call.resumeRole==="initiator"){
        if(call.resumeAccepted){const description=call.pc?.localDescription;if(description?.type==="offer"&&call.pc.signalingState==="have-local-offer")await signal(call,"offer",{description:{type:description.type,sdp:description.sdp}});return;}
        call.resumeAccepted=true;clearInterval(call.resumeTimer);call.resumeTimer=null;recoveryWatchdog(call);
        if(!await prepareRecovery(call))return;
        const pc=call.pc;
        await pc.setLocalDescription(await pc.createOffer());
        if(c!==call||call.pc!==pc)return;
        await signal(call,"offer",{description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
        await signal(call,"camera-state",{off:call.cameraOff}).catch(()=>{});
        await applyQuality(pc);return;
      }
      if(p.type==="end"||p.type==="decline"||p.type==="busy"){
        end(p.type==="decline"?"Call declined":p.type==="busy"?other()+" is busy":"Call ended",false);return;
      }
      if(p.type==="camera-state"&&typeof p.off==="boolean"){call.remoteCameraOff=p.off;render();return;}
      if(p.type==="accept"&&call.phase==="ringing"){
        setPhase(call,"connecting","Waiting for media permission…");arm(call,60000);
        if(!await media(call))return;
        const pc=peer(call);
        await pc.setLocalDescription(await pc.createOffer());
        if(c!==call)return;
        await signal(call,"offer",{description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
        await applyQuality(pc);
      }else if(p.type==="offer"&&call.phase==="connecting"&&call.pc?.signalingState==="stable"&&p.description?.type==="offer"){
        await call.pc.setRemoteDescription(p.description);await flush(call);
        if(c!==call)return;
        await call.pc.setLocalDescription(await call.pc.createAnswer());
        if(c!==call)return;
        await signal(call,"answer",{description:{type:call.pc.localDescription.type,sdp:call.pc.localDescription.sdp}});
        await applyQuality(call.pc);
      }else if(p.type==="answer"&&call.pc?.signalingState==="have-local-offer"&&p.description?.type==="answer"){
        await call.pc.setRemoteDescription(p.description);await flush(call);
      }else if(p.type==="ice"&&p.candidate&&typeof p.candidate.candidate==="string"){
        if(call.pc?.remoteDescription){try{await call.pc.addIceCandidate(p.candidate);}catch(_){}}
        else if(call.pending.length<150)call.pending.push(p.candidate);
      }
    }catch(e){fail(call,e);}
  }
  function playRemote(){
    if(!el.remote.srcObject)return;
    el.remote.play().catch(()=>{});
    el.audio.play().then(()=>el.resume.hidden=true).catch(()=>el.resume.hidden=false);
  }
  function bind(){
    el.remote.muted=true;el.audio.volume=Number(el.volume.value||1);
    for(const video of [el.local,el.remote])for(const event of ["loadedmetadata","playing","resize","emptied"])video.addEventListener(event,render);
    el.open.addEventListener("click",()=>{if(el.panel.hidden||collapsed)open();else if(!c){el.panel.hidden=true;render();}else{collapsed=true;render();}});
    el.split.addEventListener("click",()=>setLayout("split"));
    el.floating.addEventListener("click",()=>setLayout("floating"));
    el.layoutToggle.addEventListener("click",()=>setLayout(layout==="split"?"floating":"split"));
    const fromChat=video=>{onCallOpen();if(c)open();else start(video);};
    el.chatVideo.addEventListener("click",()=>fromChat(true));el.chatVoice.addEventListener("click",()=>fromChat(false));el.chatActive.addEventListener("click",()=>{onCallOpen();open();});
    el.video.addEventListener("click",()=>start(true));
    el.voice.addEventListener("click",()=>start(false));
    el.accept.addEventListener("click",accept);
    el.decline.addEventListener("click",()=>{if(c)signal(c,"decline").catch(()=>{});end("Call declined",false);el.panel.hidden=true;render();});
    el.end.addEventListener("click",()=>end());
    el.min.addEventListener("click",()=>{if(!c){el.panel.hidden=true;render();return;}collapsed=!collapsed;render();});
    el.move.addEventListener("click",()=>el.panel.classList.toggle("call-left"));
    el.mic.addEventListener("click",()=>{if(!c?.stream)return;c.muted=!c.muted;c.stream.getAudioTracks().forEach(t=>t.enabled=!c.muted);remember(c);render();});
    el.camera.addEventListener("click",async()=>{
      const call=c;if(!call?.videoSender||call.cameraBusy)return;
      call.cameraBusy=true;render();
      try{
        if(!call.cameraOff){
          await call.videoSender.replaceTrack(null);
          call.stream.getVideoTracks().forEach(t=>{t.stop();call.stream.removeTrack(t);});
          call.cameraOff=true;signal(call,"camera-state",{off:true}).catch(()=>{});
        }else{
          const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30},facingMode:"user"},audio:false});
          const track=stream.getVideoTracks()[0];
          if(c!==call){stream.getTracks().forEach(t=>t.stop());return;}
          try{await call.videoSender.replaceTrack(track);}catch(e){track.stop();throw e;}
          if(c!==call){track.stop();return;}
          call.stream.addTrack(track);call.cameraOff=false;signal(call,"camera-state",{off:false}).catch(()=>{});await applyQuality(call.pc);
        }
      }catch(e){notify(e?.message||"Could not change camera.");}
      finally{call.cameraBusy=false;if(c===call){remember(call);render();}}
    });
    el.volume.addEventListener("input",()=>{el.audio.volume=Number(el.volume.value);});
    el.resume.addEventListener("click",playRemote);
    window.addEventListener("pagehide",()=>{if(c?.resumable)remember(c);else if(c)end("Call ended");});
    window.addEventListener("pageshow",()=>{if(c?.resumable){if(c.pc?.connectionState==="failed"||c.pc?.connectionState==="closed")beginRecovery(c);else playRemote();}else if(ready)initiateRecovery();});
    render();
  }
  return {
    bind,
    open,
    moveTo(host){
      const dock=$("callDock");if(!host||dock.parentElement===host)return;
      // Preserve the same media elements/peer connection; resume playback after reparenting.
      if(typeof host.moveBefore==="function"&&dock.isConnected&&host.isConnected){
        try{host.moveBefore(dock,null);}catch(_){host.appendChild(dock);}
      }else host.appendChild(dock);
      render();
      if(el.local.srcObject)el.local.play().catch(()=>{});
      if(el.remote.srcObject)el.remote.play().catch(()=>{});
    },
    attach(ch){channel=ch;ready=false;partnerPresent=false;render();},
    setReady(value){
      ready=value;
      if(!value){partnerPresent=false;if(c)status(c.pc?.connectionState==="connected"?"Call active · reconnecting controls…":"Reconnecting call…");}
      else if(c?.pc?.connectionState==="connected")status("Connected");
      if(!c&&!el.panel.hidden)status(!ready?"Connecting to the private room…":!peerAvailable()?"Waiting for "+other()+" to join…":"Call "+other());
      render();if(ready)initiateRecovery();
    },
    setPartnerPresent(value){
      const was=partnerPresent;partnerPresent=!!value;
      if(c){const active=c;clearTimeout(active.presenceTimer);
        if(!partnerPresent&&active.pc?.connectionState!=="connected")active.presenceTimer=setTimeout(()=>{
          if(c===active&&!partnerPresent&&active.pc?.connectionState!=="connected")end(other()+" left the call room.",false);
        },90000);
        else if(partnerPresent&&active.pc?.connectionState==="connected")status("Connected");
      }

      if(!c&&!el.panel.hidden&&was!==partnerPresent)status(partnerPresent?"Call "+other():"Waiting for "+other()+" to join…");render();
    },
    setLobbyPresent(value){const was=lobbyPresent;lobbyPresent=!!value;if(!c&&!el.panel.hidden&&was!==lobbyPresent)status(!ready?"Connecting to the private room…":peerAvailable()?"Call "+other():"Waiting for "+other()+" to join…");render();},
    onMessage(payload,ch){queue=queue.then(()=>{if(channel===ch)return receive(payload);}).catch(console.warn);},
    detach(){if(c)end();else forget();channel=null;ready=false;partnerPresent=false;lobbyPresent=false;el.panel.hidden=true;collapsed=false;render();}
  };
}
