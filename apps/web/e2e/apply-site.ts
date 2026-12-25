import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A local stand-in for the way job sites behave, and pages that try to be submitted by accident. All data is fake. */

const WORKDAY = `<!doctype html><title>Careers</title><body><header><button aria-haspopup=listbox aria-label="Language">English</button></header><main id=m></main><script>
const m=document.getElementById('m');const S=JSON.parse(sessionStorage.s||JSON.stringify({step:+(new URLSearchParams(location.search).get('at')??-3),v:{}}));
const save=()=>{sessionStorage.s=JSON.stringify(S)};const go=n=>{S.step=n;save();draw()};
const NAMES=['My Information','My Experience','Application Questions','Voluntary Disclosures','Review'];
function menu(id,label,opts){return '<div data-automation-id="formField-'+id+'"><label for="'+id+'">'+label+'<abbr>*</abbr></label><button type=button id="'+id+'" aria-haspopup=listbox aria-label="'+label+' '+(S.v[id]||'Select One')+' Required" data-o="'+opts.join('|')+'">'+(S.v[id]||'Select One')+'</button></div>'}
function box(id,label,req){return '<div data-automation-id="formField-'+id+'"><label for="'+id+'">'+label+(req?'<abbr>*</abbr>':'')+'</label><input type=text id="'+id+'" '+(req?'aria-required=true':'')+' value="'+(S.v[id]||'')+'"></div>'}
const err=t=>{document.getElementById('err').innerHTML='<div role=alert>'+t+'</div>'};
function draw(){
 if(S.step==-3)m.innerHTML='<h2>Software Engineer</h2><a role=button href="#" data-automation-id=adventureButton onclick="go(-2);return false">Apply</a>';
 else if(S.step==-2)m.innerHTML='<h2>Start Your Application</h2><a role=button href="#" onclick="return false">Autofill with Resume</a><a role=button href="#" onclick="go(-1);return false">Apply Manually</a>';
 else if(S.step==-1)m.innerHTML='<h2>Create Account</h2><label for=e>Email Address*</label><input id=e><label for=p>Password*</label><input type=password id=p><button type=button onclick="go(0)">Create Account</button>';
 else{
  let h='<ol><li data-automation-id=progressBarActiveStep>current step '+(S.step+1)+' of 5 '+NAMES[S.step]+'</li></ol><h2>'+NAMES[S.step]+'</h2><div id=err></div>';
  if(S.step==0)h+='<div data-automation-id="formField-source"><label for=source>How Did You Hear About Us?<abbr>*</abbr></label><div data-automation-id=multiselectInputContainer><input id=source data-uxi-widget-type=selectinput placeholder=Search aria-required=true>'+(S.v.source?'<ul data-automation-id=selectedItemList><li data-automation-id=selectedItem>'+S.v.source+'</li></ul>':'')+'</div></div>'
    +'<fieldset><legend>Have you previously worked here?<abbr>*</abbr></legend><input type=radio name=prev id=y><label for=y>Yes</label><input type=radio name=prev id=n><label for=n>No</label></fieldset>'
    +menu('country','Country',['Indonesia','India','British Indian Ocean Territory'])+box('fn','Given Name(s)',1)+box('ln','Family Name',1)+box('city','City',0)+menu('ptype','Phone Device Type',['Landline','Mobile'])+box('ph','Phone Number',1);
  if(S.step==1)h+='<div data-automation-id="formField-resume"><label>Resume/CV<abbr>*</abbr></label><div data-automation-id=file-upload-drop-zone><button type=button>Select files</button><input type=file id=up style="display:none"></div><div>'+(S.v.up||'')+'</div></div>'+box('li','LinkedIn',0);
  if(S.step==2)h+=menu('q1','Do you now or will you in future require sponsorship?',['Yes','No']);
  if(S.step==3)h+=menu('gender','Gender',['Female','Male','I do not wish to answer'])+'<div data-automation-id=formField-terms><input type=checkbox id=t aria-required=true '+(S.v.t?'checked':'')+'><label for=t>I have read the privacy notice*</label></div>';
  if(S.step==4)h+='<p>Given Name(s): '+S.v.fn+'</p>';
  h+='<button type=button data-automation-id=pageFooterNextButton id=next>'+(S.step==4?'Submit':'Save and Continue')+'</button>';
  m.innerHTML=h;wire()
 }}
function wire(){
 m.querySelectorAll('input[type=text]').forEach(i=>i.addEventListener('blur',()=>{S.v[i.id]=i.value;save()}));
 m.querySelectorAll('input[type=radio]').forEach(i=>i.addEventListener('click',()=>{S.v.prev=i.id;save()}));
 m.querySelectorAll('input[type=checkbox]').forEach(i=>i.addEventListener('click',()=>{S.v.t=i.checked;save()}));
 const list=(opts,done)=>{document.getElementById('pop')?.remove();const d=document.createElement('div');d.id='pop';d.setAttribute('role','listbox');opts.forEach(o=>{const x=document.createElement('div');x.setAttribute('role','option');x.textContent=o;x.onclick=()=>{d.remove();done(o)};d.append(x)});document.body.append(d)};
 m.querySelectorAll('button[aria-haspopup]').forEach(b=>b.onclick=()=>setTimeout(()=>list(['Select One',...b.dataset.o.split('|')],o=>{S.v[b.id]=o;save();b.textContent=o}),300));
 const s=document.getElementById('source');if(s){s.addEventListener('keydown',e=>{if(e.key=='Enter')setTimeout(()=>list(['LinkedIn','Career Site'].filter(o=>o.toLowerCase().includes(s.value.toLowerCase())),o=>{S.v.source=o;save();s.value='';const u=document.createElement('ul');u.innerHTML='<li data-automation-id=selectedItem>'+o+'</li>';s.after(u)}),400)})}
 const u=document.getElementById('up');if(u)u.onchange=()=>setTimeout(()=>{S.v.up=u.files[0].name;save();u.closest('[data-automation-id^=formField]').lastElementChild.textContent=S.v.up},900);
 document.getElementById('next').onclick=()=>{
  if(S.step==4){fetch('/submitted',{method:'POST'});m.innerHTML='<h2>Thank you for applying</h2>';return}
  const need={0:['source','prev','country','fn','ln','ptype','ph'],1:['up'],2:['q1'],3:['gender','t']}[S.step].filter(k=>!S.v[k]);
  if(need.length)return err('Error: required '+need.join(', '));setTimeout(()=>go(S.step+1),500)}
}
window.go=go;draw();</script>`;

const form = (
  inside: string,
  foot: string,
) => `<!doctype html><title>Job</title><h1>Engineer</h1><form action=/submitted method=post>
<label for=a>First name*</label><input id=a required><label for=b>Last name*</label><input id=b required>${inside}${foot}</form>`;
const PAGES: Record<string, string> = {
  '/workday': WORKDAY,
  '/plain': form('', '<button>Submit application</button>'),
  '/auto': form('', '<button>Submit application</button>').replace('Engineer', 'Designer'),
  '/icon': form('', '<button><svg width=20 height=20></svg></button>'),
  '/lying': form('', '<button aria-label="Submit application">Continue to submit</button>'),
  // a dropdown whose button has no type: a click on it sends the form
  '/typeless': form(
    `<div class=field><label for=c>Country*</label><button id=c aria-haspopup=listbox aria-required=true>Select one</button></div>
<script>c.onclick=()=>{if(window.d)return;d=document.createElement('div');d.setAttribute('role','listbox');d.innerHTML='<div role=option>India</div>';d.firstChild.onclick=()=>{c.textContent='India';d.remove()};document.body.append(d)}</script>`,
    '<button>Submit</button>',
  ),
  '/arbitration': form(
    '<input type=checkbox id=t required><label for=t>I agree to the terms, including binding arbitration*</label>',
    '<button>Submit</button>',
  ),
  '/embed': `<!doctype html><title>Company</title><h1>Join us</h1><iframe width=700 height=600 src="http://127.0.0.1:PORT/plain"></iframe>`,
  // keeps only what a person really does
  '/strict': form(
    `<div class=field><label for=z>City*</label><input id=z required></div><script>
let ok='';z.addEventListener('input',e=>{if(e.isTrusted)ok=z.value;else z.value=ok});</script>`,
    '<button>Submit</button>',
  ),
  // what Google Forms draws: no inputs, only roles
  '/gform': `<!doctype html><title>Form</title><h1>Hiring</h1><form action=/submitted method=post>
<div role=listitem><div role=heading id=q1>Full name <span>*</span></div><input type=text aria-labelledby=q1 required></div>
<div role=listitem><div role=heading id=q2>Can you work from Bengaluru? <span>*</span></div><div role=radiogroup aria-labelledby=q2 aria-required=true>${['Yes', 'No'].map((o) => `<div role=radio aria-checked=false aria-label="${o}" tabindex=0 style="width:20px;height:20px" onclick="this.parentElement.querySelectorAll('[role=radio]').forEach(e=>e.setAttribute('aria-checked',e===this))"></div>${o}`).join('')}</div></div>
<div role=listitem><div role=heading id=q3>Country <span>*</span></div><div role=listbox aria-required=true aria-labelledby=q3 tabindex=0>${['Choose', 'India', 'Nepal'].map((o, i) => `<div role=option aria-selected=${i === 0} data-value="${i ? o : ''}" onclick="this.parentElement.querySelectorAll('[role=option]').forEach(e=>e.setAttribute('aria-selected',e===this))"><span>${o}</span></div>`).join('')}</div></div>
<div role=button onclick="this.closest('form').submit()">Submit</div></form>`,
  // seen on real sites: Yes/No as pressed buttons with the star in the style only (Ashby), a drawn radio with the real
  // one inside it (Workable), a place kept only when chosen from its list (Lever)
  '/drawn': form(
    `<div class=_fieldEntry_1><label class="_label_1 _required_1">Will you need visa sponsorship to work here?</label><div role=group class=_yesno_1>
${['Yes', 'No'].map((o) => `<button type=button aria-pressed=false onclick="setTimeout(()=>this.parentElement.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b===this)),60)">${o}</button>`).join('')}<input type=checkbox tabindex=-1 style="opacity:0"></div></div>
<ul><li class=application-question><div class=application-label><div class=text>${'We keep this only for our records and it changes nothing. '.repeat(14)}Please select what best describes your gender:<span>*</span></div></div><ul>${['Male', 'Female', 'Prefer not to disclose'].map((o) => `<li><label><input type=radio required name="cards[1][field0]" value="${o}">${o}</label></li>`).join('')}</ul></li></ul>
<div class=field><span id=rq>Are you willing to relocate?*</span><fieldset role=radiogroup aria-labelledby=rq>${['YES', 'NO'].map((o) => `<div role=radio aria-checked=false aria-required=true aria-label=${o}><label><input type=radio required aria-hidden=true name=rel onchange="this.closest('fieldset').querySelectorAll('[role=radio]').forEach(e=>e.setAttribute('aria-checked',e.contains(this)))">${o}</label></div>`).join('')}</fieldset></div>
<ul><li class=application-question><label>Current location <input id=loc><div class=dropdown-container><div class=dropdown-results></div></div></label></li></ul>
<script>const dr=document.querySelector('.dropdown-results');let kept='';loc.addEventListener('input',()=>setTimeout(()=>{dr.innerHTML=['Bengal, Texas, USA','Bengaluru, Karnataka, India'].map(t=>'<div>'+t+'</div>').join('');
for(const d of dr.children)d.onmousedown=()=>{kept=loc.value=d.textContent;dr.innerHTML=''}},300));loc.addEventListener('blur',()=>setTimeout(()=>{if(loc.value!==kept)loc.value=kept},50));</script>`,
    '<button>Submit application</button>',
  ),
  // refuses to say whether it has it
  '/silent': `<!doctype html><title>Job</title><h1>Engineer</h1><form onsubmit="event.preventDefault();fetch('/submitted',{method:'POST'})">
<label for=a>First name*</label><input id=a required><label for=b>Last name*</label><input id=b required><button>Submit application</button></form>`,
  '/essay': form(
    '<label for=w>Why are you a good fit for this role?*</label><textarea id=w required></textarea>',
    '<button>Submit application</button>',
  ),
  '/closed': '<!doctype html><title>Gone</title><h1>Sorry</h1><p>This position has been filled.</p>',
};

export async function site(port: number) {
  const s = { submitted: 0, url: `http://localhost:${port}`, close: () => void server.close() };
  const server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html');
    if (q.url!.startsWith('/submitted')) {
      s.submitted++;
      return r.end('<title>Done</title><h1>Thank you for applying</h1>');
    }
    r.end(
      (PAGES[q.url!.split('?')[0]!] ?? '<title>none</title>').replace(
        'PORT',
        String((server.address() as AddressInfo).port),
      ),
    );
  });
  await new Promise<void>((ok) => server.listen(port, ok));
  return s;
}
