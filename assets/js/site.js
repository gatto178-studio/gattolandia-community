(()=> {
  "use strict";
  const byId=(id)=>document.getElementById(id);
  const road=byId("roadmap");
  const controls=[...road.querySelectorAll("button[data-step]")];
  const pick=(step)=>{
    road.dataset.currentStep=step;
    controls.forEach((button)=>{
    const active=button.dataset.step===step;
    button.setAttribute("aria-pressed",String(active));
    byId(button.getAttribute("aria-controls")).hidden=!active;
    });
  };
  controls.forEach((button)=>button.addEventListener("click",()=>pick(button.dataset.step)));
  pick("1"); road.classList.add("is-interactive");

  const form=byId("candidatura"), box=byId("bozza"), output=byId("testo-bozza"), status=byId("esito"), idea=byId("idea"), nick=byId("nickname");
  const clean=(str)=>str.trim().replace(/[\x00-\x09\x0B-\x1F\x7F]/g," ").replace(/[\u202A-\u202E\u2066-\u2069]/g,"");
  const erase=(announce)=>{ output.value=""; box.hidden=true; status.textContent=announce?"Dati del modulo cancellati.":""; };
  form.addEventListener("input",()=>{
    if(!box.hidden){ erase(false); status.textContent="Dati modificati: crea una nuova bozza."; }
  });
  form.addEventListener("submit",(event)=>{
    event.preventDefault();
    const blurb=clean(idea.value), alias=clean(nick.value);
    if(blurb.length<15){status.textContent="Scrivi almeno 15 caratteri utili per spiegare come vuoi aiutare.";idea.focus();return;}
    if(alias.length===1){status.textContent="Il nickname deve avere almeno due caratteri, oppure puoi lasciarlo vuoto.";nick.focus();return;}
    output.value=["CANDIDATURA · GATTOLANDIA",alias?"Nickname: "+alias:"", "Area: "+byId("area").value,"","Come vorrei aiutare:",blurb,"","Dichiaro di avere almeno 14 anni, un account GitHub con conoscenze di base, un account Discord e di saper usare almeno un agente AI.","Ho capito che la collaborazione è volontaria e senza compenso in denaro.","","Bozza locale, non inviata."].filter((line,index)=>index!==1||line).join("\n");
    box.hidden=false;
    status.textContent="Bozza pronta. Nessun dato è stato inviato.";
    byId("titolo-bozza").focus();
  });
  byId("copia").addEventListener("click",async()=>{
    try{if(!navigator.clipboard) throw new Error("clipboard");await navigator.clipboard.writeText(output.value);status.textContent="Testo copiato. Nessun invio.";
    }catch{output.focus();output.select();status.textContent="Testo selezionato. Copialo con Ctrl+C o con il comando Copia del dispositivo.";}
  });
  byId("scarica").addEventListener("click",()=>{
    const url=URL.createObjectURL(new Blob([output.value+"\n"],{type:"text/plain;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="Gattolandia_candidatura.txt";document.body.append(a);a.click();a.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),2000);
    status.textContent="Download richiesto. Nessun dato è stato inviato.";
  });
  byId("azzera").addEventListener("click",()=>{form.reset();erase(true);nick.focus();});
  byId("campi").disabled=false;
})();
