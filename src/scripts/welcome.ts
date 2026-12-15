import type { Network } from "./network.js";

export function identity(network?:Network) {
  const heading=document.createElement("div");
  heading.className="pnt-network-heading";
  if (network?.logo) {
    const logo=heading.appendChild(document.createElement("img"));
    logo.src=network.logo;
    logo.alt="";
  }
  if (network?.publicName) heading.append(document.createTextNode(network.publicName));
  return heading;
}

export function showWelcome(network:Network,preview=false) {
  const popup=document.createElement("dialog");
  popup.className="pnt-terminal";
  if (!preview) popup.id="pnt-network-welcome";
  popup.setAttribute("aria-label",preview ? "Welcome preview" : network.publicName || "Network welcome");
  const title=identity(network);
  if (!network.publicName) title.append("NetSpace");
  const close=document.createElement("button");
  close.type="button";
  close.className="fa-solid fa-xmark";
  close.setAttribute("aria-label","Close welcome");
  close.onclick=()=>popup.close();
  const text=document.createElement("pre");
  text.tabIndex=0;
  const message=network.welcome;
  const typing=network.typewriter && !matchMedia("(prefers-reduced-motion: reduce)").matches && message.length>0;
  const characters=typing ? Array.from(message) : [];
  const output=text.appendChild(document.createTextNode(""));
  let frame=0;
  function finish() {
    cancelAnimationFrame(frame);
    popup.removeEventListener("click",finish);
    output.data=message;
    text.toggleAttribute("data-full-line",message.length-message.lastIndexOf("\n")-1>=80);
    text.removeAttribute("title");
    text.removeAttribute("data-typing");
    if (typing) text.scrollTop=text.scrollHeight;
  }
  popup.append(title,close,text);
  popup.onkeydown=event=>{
    if (event.key==="Escape") {event.preventDefault();event.stopPropagation();popup.close();}
    else if (event.target===text && (event.key==="Enter" || event.key===" ")) {
      event.preventDefault();
      finish();
    }
  };
  popup.onclose=()=>{cancelAnimationFrame(frame);popup.remove();};
  document.body.append(popup);
  if (preview) popup.showModal();
  else popup.show();
  if (typing) {
    let elapsed=performance.now();
    let shown=0;
    text.title="Click to skip typing";
    text.dataset.typing="";
    popup.addEventListener("click",finish,{once:true});
    function tick(now:number) {
      if (!popup.open) return;
      let end=shown;
      while (end<characters.length) {
        const next=elapsed+(characters[end]===" " ? 4 : 16);
        if (next>now) break;
        elapsed=next;
        end++;
      }
      if (end>=characters.length) {
        finish();
        return;
      }
      if (end>shown) {
        output.appendData(characters.slice(shown,end).join(""));
        shown=end;
        text.scrollTop=text.scrollHeight;
      }
      frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  } else finish();
  return popup;
}
