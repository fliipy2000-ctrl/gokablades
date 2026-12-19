(function(){
var MODE=document.body.getAttribute("data-mode")==="dropoff"?"dropoff":"pickup";
var pass=""; try{pass=sessionStorage.getItem("gb_driver")||""}catch(e){}
function $(i){return document.getElementById(i)}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function api(method,body){return fetch("/api/driver",{method:method,headers:{"x-passcode":pass,"content-type":"application/json"},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().then(function(j){j._s=r.status;return j})})}
function tm(t){return new Date(t).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/London"})}
function render(id,list,kind){
 var el=$(id); if(!list.length){el.innerHTML='<div class="card note">No stops yet.</div>';return}
 var first=-1;list.some(function(x,i){if(!x.doneAt&&!x.cancelledAt){first=i;return true}});
 var word=kind==="pickup"?"Picked up":"Dropped off", act=kind==="pickup"?"Mark picked up":"Mark dropped off";
 el.innerHTML=list.map(function(s,i){
  if(s.cancelledAt){
   return '<div class="card cxl"><div class="nm"><span class="n">Job '+s.job+'</span>'+esc(s.name)+'</div><div class="ad">'+esc(s.address)+'</div><div class="mt"><b>CANCELLED</b> by customer at '+tm(s.cancelledAt)+' &middot; <a href="tel:'+esc(s.phone)+'">'+esc(s.phone)+'</a></div></div>'}
  if(s.doneAt){
   return '<div class="card done fin"><div class="nm"><span class="n">Job '+s.job+'</span>'+esc(s.name)+'</div><div class="ad">'+esc(s.address)+'</div>'+
   '<div class="mt">&#10003; '+word+' at '+tm(s.doneAt)+'</div><button class="ghost" data-c="undo" data-k="'+kind+'" data-i="'+esc(s.id)+'">Undo</button></div>'}
  return '<div'+(i===first?' id="nextjob"':'')+' class="card'+(s.sentAt?' sent':'')+'"><div class="nm"><span class="n">Job '+s.job+'</span>'+esc(s.name)+'</div><div class="ad">'+esc(s.address)+'</div><div class="mt">'+esc(s.knives)+' knives &middot; <a href="tel:'+esc(s.phone)+'">'+esc(s.phone)+'</a></div>'+
  (s.sentAt?'<button disabled>Alert sent at '+tm(s.sentAt)+'</button>':'<button data-k="'+kind+'" data-i="'+esc(s.id)+'">10 mins away</button>')+
  '<button class="ok" data-c="done" data-k="'+kind+'" data-i="'+esc(s.id)+'">'+act+'</button></div>'}).join("");
}
function links(id,ls){ $(id).innerHTML=ls.map(function(l,i){return '<a class="btn map" target="_blank" rel="noopener" href="'+esc(l)+'">Open route in Google Maps'+(ls.length>1?' (part '+(i+1)+')':'')+'</a>'}).join("")}
function toNext(){
 var c=$("nextjob"),a=$("auto"); if(!c)return;
 var off=(a?a.getBoundingClientRect().height:0)+16;
 window.scrollTo({top:c.getBoundingClientRect().top+window.pageYOffset-off,behavior:"smooth"});
}
function load(go){
 return api("GET").then(function(j){
  if(j._s===401){try{sessionStorage.removeItem("gb_driver")}catch(e){}; $("app").hidden=true;$("login").hidden=false;$("lmsg").textContent="Wrong passcode.";return}
  if(!j.ok){$("login").hidden=true;$("app").hidden=false;$("lst").innerHTML='<div class="card msg">Driver page is not set up yet.</div>';return}
  $("login").hidden=true;$("app").hidden=false;
  $("smsnote").textContent=j.smsReady?"Customers get an email and a text.":"Customers get an email. Text messages are not set up yet.";
  render("lst",MODE==="pickup"?j.pickups:j.dropoffs,MODE);links("lnk",MODE==="pickup"?j.pickupLinks:j.dropoffLinks);
  if(go)setTimeout(toNext,50);
 }).catch(function(){$("lmsg").textContent="Could not load. Check your connection."});
}
$("go").onclick=function(){pass=$("pw").value;try{sessionStorage.setItem("gb_driver",pass)}catch(e){}load()};
$("pw").onkeydown=function(e){if(e.key==="Enter")$("go").click()};
$("rf").onclick=load;
document.addEventListener("click",function(e){
 var c=e.target.closest("button[data-c]");
 if(c){c.disabled=true;api("POST",{action:"complete",kind:c.dataset.k,id:c.dataset.i,undo:c.dataset.c==="undo"}).then(function(j){if(j.ok)load(c.dataset.c==='done');else{c.disabled=false;c.textContent="Failed - tap to try again"}}).catch(function(){c.disabled=false;c.textContent="Failed - tap to try again"});return}
 var b=e.target.closest("button[data-k]:not([data-c])"); if(!b)return;
 if(!b.classList.contains("arm")){b.classList.add("arm");b.textContent="Tap again to send";setTimeout(function(){if(b.isConnected&&!b.disabled){b.classList.remove("arm");b.textContent="10 mins away"}},4000);return}
 b.disabled=true;b.textContent="Sending...";
 api("POST",{kind:b.dataset.k,id:b.dataset.i}).then(function(j){
  if(j.ok){b.textContent="Sent at "+tm(j.sentAt)+(j.sms==="failed"?" (text failed)":"");b.classList.remove("arm");b.closest(".card").classList.add("sent");load(true)}
  else{b.disabled=false;b.classList.remove("arm");b.textContent="Failed - tap to try again"}
 }).catch(function(){b.disabled=false;b.classList.remove("arm");b.textContent="Failed - tap to try again"});
});

var watchId=null,wake=null,lastPost=0,akind="",pos=null,tick=null;
function astat(t,c){var e=$("astat");e.textContent=t;e.className="ad "+(c||"")}
function setAuto(on){$("a-start").hidden=on;$("a-stop").hidden=!on}
function track(){
 if(!pos||!akind)return;
 api("POST",{action:"track",kind:akind,lat:pos.latitude,lon:pos.longitude}).then(function(j){
  if(!j.ok){astat("Could not check your position. Retrying...","msg");return}
  if(j.done){astat("All "+(akind==="pickup"?"pickups":"drop offs")+" have been alerted. You can stop auto alerts.","ok");return}
  var n=j.next;
  if(j.sent){astat("Alert sent to "+j.sent.name+".","ok");load(true)}
  else if(n&&n.etaMin!==null)astat("Next: Job "+n.job+" "+n.name+" - about "+n.etaMin+" min away"+(n.source==="estimate"?" (rough estimate)":""))
  else astat("Next: "+(n?n.name:"")+" - address could not be placed, use the button.","msg");
 }).catch(function(){astat("No connection. Retrying...","msg")});
}
function startAuto(kind){
 if(!navigator.geolocation){astat("This phone does not support location.","msg");return}
 akind=kind;astat("Waiting for your location...");setAuto(true);
 watchId=navigator.geolocation.watchPosition(function(p){pos=p.coords;var now=Date.now();if(now-lastPost>20000){lastPost=now;track()}},
  function(e){astat(e.code===1?"Location is blocked. Allow location for this site and try again.":"Could not get your location.","msg");stopAuto(true)},
  {enableHighAccuracy:true,maximumAge:10000,timeout:30000});
 tick=setInterval(function(){if(pos&&Date.now()-lastPost>25000){lastPost=Date.now();track()}},5000);
 if(navigator.wakeLock){navigator.wakeLock.request("screen").then(function(l){wake=l}).catch(function(){})}
}
function stopAuto(keepMsg){
 if(watchId!==null){navigator.geolocation.clearWatch(watchId);watchId=null}
 if(tick){clearInterval(tick);tick=null}
 if(wake){try{wake.release()}catch(e){}wake=null}
 akind="";pos=null;setAuto(false);if(!keepMsg)astat("Auto alerts stopped.");
}
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible"&&akind&&navigator.wakeLock&&!wake){navigator.wakeLock.request("screen").then(function(l){wake=l}).catch(function(){})}});
$("a-start").onclick=function(){startAuto(MODE)};
$("a-stop").onclick=function(){stopAuto()};
if(pass)load();
})();
