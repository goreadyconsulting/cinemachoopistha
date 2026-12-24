/* Installable app entry point. This file never accesses private cinema data. */
(() => {
  const buttons=[...document.querySelectorAll("[data-pwa-install]")],dialog=document.getElementById("pwaInstallDialog");
  const steps=document.getElementById("pwaInstallSteps"),close=document.getElementById("pwaInstallClose");
  const standalone=window.matchMedia("(display-mode: standalone)");
  let pendingPrompt=null,installedThisSession=false;
  function installed(){return installedThisSession||standalone.matches||navigator.standalone===true;}
  function refresh(){for(const button of buttons)button.hidden=installed();}
  function instructions(){
    const ua=navigator.userAgent||"",ios=/iPhone|iPad|iPod/i.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
    if(ios)return ["Open this website in Safari.","Tap Share, then Add to Home Screen.","Turn on Open as Web App if the option appears, then tap Add."];
    if(/Android/i.test(ua))return ["Open this website in Chrome.","Open the browser menu (three dots).","Choose Install app or Add to Home screen and confirm."];
    if(/Macintosh/i.test(ua)&&/Safari/i.test(ua)&&!/(Chrome|Chromium|Edg)/i.test(ua))return ["In Safari, open the File menu.","Choose Add to Dock and confirm.","Open Cinema Choopistha from your Dock."];
    return ["Open this website in Chrome or Microsoft Edge.","Use the install icon in the address bar, or the browser menu’s option to install this site as an app.","Confirm installation and launch Cinema Choopistha from your app list."];
  }
  function explain(){
    steps.replaceChildren(...instructions().map(step=>{const li=document.createElement("li");li.textContent=step;return li;}));
    if(!dialog.open&&typeof dialog.showModal==="function")dialog.showModal();
    else if(!dialog.open)dialog.setAttribute("open","");
  }
  for(const button of buttons)button.addEventListener("click",async()=>{
    if(installed())return;
    if(!pendingPrompt){explain();return;}
    const prompt=pendingPrompt;pendingPrompt=null;
    try{await prompt.prompt();const result=await prompt.userChoice;if(result?.outcome==="accepted"){installedThisSession=true;refresh();}}catch(err){console.warn("App installation:",err);explain();}
  });
  close.addEventListener("click",()=>{if(typeof dialog.close==="function")dialog.close();else dialog.removeAttribute("open");});
  window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();pendingPrompt=event;refresh();});
  window.addEventListener("appinstalled",()=>{installedThisSession=true;pendingPrompt=null;refresh();if(dialog.open)dialog.close();});
  if(typeof standalone.addEventListener==="function")standalone.addEventListener("change",refresh);else standalone.addListener?.(refresh);
  refresh();
  if("serviceWorker" in navigator&&window.isSecureContext){
    // Never force-reload a live call. The worker handles only offline fallback/static icons.
    navigator.serviceWorker.register("./sw.js",{scope:"./",updateViaCache:"none"}).then(reg=>{
      let checked=Date.now();
      document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&Date.now()-checked>3600000){checked=Date.now();reg.update().catch(()=>{});}});
    }).catch(err=>console.warn("App service worker:",err));
  }
})();
