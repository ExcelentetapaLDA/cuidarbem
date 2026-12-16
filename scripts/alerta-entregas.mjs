// Alerta mensal de entregas de material em falta (corre no GitHub Actions, sem depender da app aberta).
// Usa a mesma lógica da página "Entregas de Material → Balanço do mês" do index.html
// e a mesma marca em Firebase (entregas_alertas/{res}_{AAAA-MM}), por isso nunca envia duas vezes.
const FB = 'https://cuidarbem-4af96-default-rtdb.europe-west1.firebasedatabase.app';
const FB_API_KEY = 'AIzaSyAiqR1f8dy-LmdtwzhNy4Qwjg3HSbJ6Jt8';
const HUB_URL = 'https://faturasai-production.up.railway.app';
const EMAIL_SECRET = process.env.EMAIL_SECRET;
const EG_ALERTA_EMAIL = process.env.ALERTA_EMAIL || 'suse.carvalho@casadossonhos-residencias.com';
const EG_DIA_CORTE = 24, EG_UN_DEFAULT = 20, EG_TOLERANCIA = 0.9;
const EG_SEED_R1 = ['Américo da Costa Silva','Angelina Simões Lopes Farinha','Donzília Maria Pita Rijo','Judit Simões Viegas','Liliana Fernanda Da Silva Nunes Sousa','Manuel Rodrigues','Maria Dolores de Freitas Ferreira','Maria Eulália Pesca de Oliveira Aleixo','Maria Filomena da Silva Correia','Maria Guiomar Nunes','Maria Helena Rodrigues','Maria Olívia Conceição Rodrigues Mateus','Maria Pires Serrano','Maria Rosário Conceição Fragoso Santos','Porfírio Catarino de Jesus','Ilda Monteiro Rosa Tiago','Virgínia Lopes Tenrinho Martins','Bazília de Lurdes Mocinha Centeno Vieira','Inês Fialho Alcario Salgueiro Grácio','Isabel Prazeres de Matos Farias','Mariana Rosa Dordio Peralta Severino','Antónia Maria da Cruz Maio','Ângela Maria Rodrigues Caetano Cruz','Maria Margarida Moniz de Amaral Azevedo','Fernanda Laura dos Santos Gonçalves Ralha'];
const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

const norm = n => String(n||'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z\s]/g,' ').split(/\s+/).filter(p=>p&&!['de','da','do','dos','das','e'].includes(p));
const egKey = n => norm(n).join('_') || 'sem_nome';
const esc = t => String(t==null?'':t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function mesConsumo(d){ const [y,m,dd]=(d||'').split('-').map(Number); if(!y||!m) return ''; let yy=y,mm=m+(dd>=EG_DIA_CORTE?1:0); if(mm>12){mm=1;yy++;} return `${yy}-${String(mm).padStart(2,'0')}`; }
const mesLabel = ym => { const [y,m]=ym.split('-'); return `${MESES[Number(m)-1]} ${y}`; };
const diasMes = ym => { const [y,m]=ym.split('-').map(Number); return new Date(y,m,0).getDate(); };
function classif(it){
  const t=(it.material||'').toLowerCase(); let cat='outro';
  if(/cueca|fralda|pants|slip/.test(t)) cat='fraldas'; else if(/penso|lady/.test(t)) cat='pensos'; else if(/resguard/.test(t)) cat='resguardos';
  let uni=parseInt(it.uni)||null; if(!uni){ const n=(t.match(/\d+/g)||[]).map(Number).filter(x=>x>=5); uni=n.length?n[n.length-1]:EG_UN_DEFAULT; }
  return {cat, un:(parseInt(it.qtd)||0)*uni};
}

let token = '';
const q = () => token ? `?auth=${token}` : '';
async function fbG(p){ const r=await fetch(`${FB}/${p}.json${q()}`); if(!r.ok) throw new Error(`GET ${p}: ${r.status}`); return r.json(); }
async function fbS(p,d){ const r=await fetch(`${FB}/${p}.json${q()}`,{method:'PUT',body:JSON.stringify(d)}); if(!r.ok) throw new Error(`PUT ${p}: ${r.status}`); }
async function fbD(p){ await fetch(`${FB}/${p}.json${q()}`,{method:'DELETE'}); }

async function login(){
  const pass = process.env.CB_ADM_PASSWORD;
  if(!pass) throw new Error('Falta o secret CB_ADM_PASSWORD (formato: cb-PIN-x, com o PIN de administrador)');
  if(!EMAIL_SECRET && process.env.SIMULAR !== 'true') throw new Error('Falta o secret EMAIL_SECRET');
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FB_API_KEY}`,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'adm@cuidarbem-auth.local',password:pass,returnSecureToken:true})});
  const j = await r.json(); if(!j.idToken) throw new Error('Login Firebase falhou: '+JSON.stringify(j.error||j)); token = j.idToken;
}

function mesmoNome(a,b){
  const ta=norm(a), tb=norm(b); if(!ta.length||!tb.length) return false;
  if(ta.join(' ')===tb.join(' ')) return true;
  if(ta[0]===tb[0]&&ta[ta.length-1]===tb[tb.length-1]){ const sa=new Set(ta),sb=new Set(tb); let i=0; sa.forEach(x=>{if(sb.has(x))i++;}); if(i/Math.min(sa.size,sb.size)>=0.8) return true; }
  const [c,l]=ta.length<=tb.length?[ta,tb]:[tb,ta]; return c.length>=2 && c.every(t=>l.includes(t));
}
function residentes(res, entregas, nec){
  const map={};
  if(res==='r1') EG_SEED_R1.forEach(n=>{const k=egKey(n); map[k]={key:k,nome:n,res:'r1'};});
  Object.entries(nec).forEach(([k,v])=>{ if(v.res===res) map[k]={key:k,nome:v.utente,res}; });
  return Object.values(map).filter(x=>!(nec[x.key]&&nec[x.key].ativo===false)).map(x=>({...x,nec:nec[x.key]||null}));
}
function balanco(res, ym, entregas, nec){
  const dias=diasMes(ym); const doMes=Object.values(entregas).filter(e=>e.res===res&&mesConsumo(e.data)===ym);
  return residentes(res,entregas,nec).map(x=>{
    const minhas=doMes.filter(e=>mesmoNome(e.utente,x.nome)); const tot={fraldas:0,pensos:0,resguardos:0};
    minhas.forEach(e=>(e.itens||[]).forEach(it=>{const c=classif(it); if(tot[c.cat]!=null) tot[c.cat]+=c.un;}));
    const datas=[...new Set(minhas.map(e=>e.data))].sort().map(d=>d.slice(8,10)+'/'+d.slice(5,7));
    const n=x.nec; let estado, falta=[];
    if(!minhas.length) estado='nao'; else if(!n||n.fraldasDia==null) estado='semnec';
    else { [['fraldas','fraldasDia','fraldas/cuecas'],['pensos','pensosDia','pensos'],['resguardos','resguardosDia','resguardos']].forEach(([c,k,l])=>{const p=Math.round((n[k]||0)*dias); if(tot[c]<p*EG_TOLERANCIA) falta.push(`${p-tot[c]} ${l}`);}); estado=falta.length?'insuf':'ok'; }
    return {...x,datas,estado,falta};
  });
}

async function main(){
  const hoje = new Date();
  const ym = process.env.MES || `${hoje.getFullYear()}-${String(hoje.getMonth()+1).padStart(2,'0')}`;
  const force = process.env.FORCAR === 'true';
  const dry = process.env.SIMULAR === 'true';
  await login();
  const [cfg, entregas, nec, msync] = await Promise.all([fbG('config'), fbG('entregas'), fbG('entregas_necessidades'), fbG('msync')]);
  const resList = (cfg && cfg.res) || [{id:'r1',nome:'Solar Villa Arruda'},{id:'r2',nome:'Casa dos Sonhos'}];
  for(const r of resList){
    let todas = balanco(r.id, ym, entregas||{}, nec||{});
    if(msync && msync[r.id]===true){
      try{
        const h = await fetch(`${HUB_URL}/api/cuidarbem/utentes?res=${r.id}`,{headers:{Authorization:'Bearer '+token}});
        const ativos = h.ok ? ((await h.json()).utentes||[]) : [];
        if(ativos.length){ const antes=todas.length; todas = todas.filter(l=>ativos.some(u=>mesmoNome(u.nome,l.nome))); console.log(`${r.id}: MySenior ligado, ${ativos.length} ativos, ${antes-todas.length} retirados (já não estão ativos)`); }
        else console.log(`${r.id}: MySenior ligado mas sem resposta válida (${h.status}); lista não filtrada`);
      }catch(e){ console.log(`${r.id}: erro MySenior: ${e.message}; lista não filtrada`); }
    } else console.log(`${r.id}: MySenior não ligado`);
    if(!todas.length){ console.log(`${r.id}: sem residentes controlados`); continue; }
    const flag = `entregas_alertas/${r.id}_${ym}`;
    if(!force && !dry && await fbG(flag)){ console.log(`${r.id} ${ym}: alerta já enviado`); continue; }
    const linhas = todas.filter(l=>l.estado==='nao'||l.estado==='insuf').sort((a,b)=>a.estado.localeCompare(b.estado)||a.nome.localeCompare(b.nome,'pt'));
    const semNec = todas.filter(l=>l.estado==='semnec').length;
    console.log(`${r.id} ${ym}: ${linhas.length} em falta, ${semNec} sem necessidades`);
    linhas.forEach(l=>console.log(`  - ${l.nome}: ${l.estado} ${l.falta.join(', ')}`));
    if(dry || !linhas.length) continue;
    const txt={nao:'Não entregou',insuf:'Insuficiente'};
    const rows = linhas.map(l=>`<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">${esc(l.nome)}</td><td style="padding:4px 8px;border-bottom:1px solid #eee;color:#B91C1C;white-space:nowrap"><strong>${txt[l.estado]}</strong></td><td style="padding:4px 8px;border-bottom:1px solid #eee">${l.datas.join(', ')||'—'}</td><td style="padding:4px 8px;border-bottom:1px solid #eee">${l.falta.length?'Faltam '+l.falta.join(', '):''}</td></tr>`).join('');
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333;max-width:680px">
      <h2 style="color:#B91C1C">⚠️ Material de incontinência em falta — ${mesLabel(ym)}</h2>
      <p><strong>${esc(r.nome)}</strong>: ${linhas.length} residente(s) cuja família não entregou o material necessário para o mês.</p>
      <table style="border-collapse:collapse;font-size:13px"><tr style="background:#f3f4f6"><th style="text-align:left;padding:4px 8px">Residente</th><th style="text-align:left;padding:4px 8px">Situação</th><th style="text-align:left;padding:4px 8px">Entregas</th><th style="text-align:left;padding:4px 8px">Em falta no mês</th></tr>${rows}</table>
      ${semNec?`<p style="color:#92400E">${semNec} residente(s) entregaram, mas ainda não têm necessidades definidas: não é possível saber se chega.</p>`:''}
      <p style="color:#888;font-size:12px">Enviado automaticamente pelo CuidarBem. Entregas a partir do dia ${EG_DIA_CORTE} contam para o mês seguinte.</p></div>`;
    await fbS(flag,{ts:Date.now(),quem:'Envio automático'});
    const resp = await fetch(`${HUB_URL}/api/enviar-email-generico`,{method:'POST',headers:{'Content-Type':'text/plain'},
      body:JSON.stringify({secret:EMAIL_SECRET,to:EG_ALERTA_EMAIL,subject:`⚠️ Entregas de material em falta — ${r.nome} — ${mesLabel(ym)}`,empresa:r.id==='r1'?'sva':'cds',html})});
    if(!resp.ok){ await fbD(flag); throw new Error(`Email falhou (${resp.status}): ${await resp.text()}`); }
    console.log(`${r.id}: email enviado`);
  }
}
main().catch(e=>{ console.error(e.message); process.exit(1); });
