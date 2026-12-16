// Testes das regras da base de dados (correm no GitHub Actions com o emulador do Firebase)
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, set, get, remove } from 'firebase/database';
import fs from 'fs';

const env = await initializeTestEnvironment({ projectId: 'demo-cuidarbem',
  database: { rules: fs.readFileSync('database.rules.json','utf8'), host: '127.0.0.1', port: 9000 } });
const conta = t => env.authenticatedContext(t, { email: `${t}@cuidarbem-auth.local`, firebase: { sign_in_provider: 'password' } }).database();
const anon = env.authenticatedContext('anon', { firebase: { sign_in_provider: 'anonymous' } }).database();
const semLogin = env.unauthenticatedContext().database();
const r1 = conta('r1'), r2 = conta('r2'), adm = conta('adm');

await env.withSecurityRulesDisabled(async c => {
  const db = c.database();
  await set(ref(db,'entregas/x2'), {utente:'B', res:'r2'});
  await set(ref(db,'entregas/x1'), {utente:'A', res:'r1'});
  await set(ref(db,'alertas/geral'), {msg:'todos', res:'all'});
  await set(ref(db,'config'), {res:[{id:'r1'}]});
});

let falhas = 0;
async function t(nome, p){ try{ await p; console.log('✔', nome); } catch(e){ falhas++; console.log('✘', nome, e.message); } }
await t('r1 cria entrega do Solar', assertSucceeds(set(ref(r1,'entregas/n1'), {utente:'C', res:'r1'})));
await t('r1 NÃO cria entrega da CDS', assertFails(set(ref(r1,'entregas/n2'), {utente:'C', res:'r2'})));
await t('r1 NÃO apaga entrega da CDS', assertFails(remove(ref(r1,'entregas/x2'))));
await t('r1 NÃO altera entrega da CDS para r1', assertFails(set(ref(r1,'entregas/x2'), {utente:'B', res:'r1'})));
await t('r1 apaga entrega do Solar', assertSucceeds(remove(ref(r1,'entregas/x1'))));
await t('r2 apaga entrega da CDS', assertSucceeds(remove(ref(r2,'entregas/x2'))));
await t('adm cria em qualquer residência', assertSucceeds(set(ref(adm,'incont/a1'), {res:'r2'})));
await t('r1 altera alerta "todas"', assertSucceeds(set(ref(r1,'alertas/geral/lido'), true)));
await t('r1 escreve noutros nós (hist)', assertSucceeds(set(ref(r1,'hist/h1'), {x:1})));
await t('r1 NÃO liga/desliga MySenior', assertFails(set(ref(r1,'msync'), {r1:true})));
await t('adm liga MySenior', assertSucceeds(set(ref(adm,'msync'), {r1:true})));
await t('r1 lê dados', assertSucceeds(get(ref(r1,'entregas'))));
await t('anónimo NÃO lê dados', assertFails(get(ref(anon,'entregas'))));
await t('sem login NÃO lê dados', assertFails(get(ref(semLogin,'entregas'))));
await t('sem login lê config (necessário antes do login)', assertSucceeds(get(ref(semLogin,'config'))));
await t('sem login NÃO escreve', assertFails(set(ref(semLogin,'hist/z'), 1)));
await env.cleanup();
if(falhas){ console.log(`${falhas} teste(s) falharam`); process.exit(1); }
console.log('Todas as regras OK');
