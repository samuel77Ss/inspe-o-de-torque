/* Sincronização das baixas de torque – Firebase (Firestore + Auth) ou modo demonstração.
   Usado pelo app de campo e pelo sistema do escritório. */
(function(){
  const CFG = window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey && !/COLE_AQUI/.test(window.FIREBASE_CONFIG.apiKey) ? window.FIREBASE_CONFIG : null;
  const SUF = window.CWA_SUF || '';   // CWA 12 = coleções originais; outras CWAs = coleções com sufixo (ex.: baixas_cwa02)
  const CWAID = SUF ? SUF.replace('_cwa','') : '12';
  const C = window.CLOUD = { mode: CFG ? 'firebase' : 'demo', user: null, pending: 0, ready: false };
  let H = {}; // handlers

  // ---------------- MODO DEMONSTRAÇÃO (sem servidor: guarda no navegador, sincroniza entre abas) ----------------
  const DK = 'torque_demo_cloud_v1'+SUF, UK = DK+'_user_'+location.pathname;
  const dLoad = ()=>{ try{ return JSON.parse(localStorage.getItem(DK))||{baixas:{},tm:null,users:{},log:[]}; }catch(e){ return {baixas:{},tm:null,users:{},log:[]}; } };
  const dSave = o=>localStorage.setItem(DK, JSON.stringify(o));
  function demoEmit(){ const o=dLoad(); C.isAdmin=true; H.onBaixas && H.onBaixas(o.baixas); H.onCorr && H.onCorr(o.corr||{}); H.onNE && H.onNE(o.ne||{}); if(o.tm && H.onTm) H.onTm(o.tm); }

  // ---------------- FIREBASE ----------------
  let app, auth, db, unsubs=[];
  function fbInit(){
    app = FB.initializeApp(CFG);
    auth = FB.getAuth(app);
    try{ db = FB.initializeFirestore(app, { localCache: FB.persistentLocalCache({ tabManager: FB.persistentMultipleTabManager() }) }); }
    catch(e){ db = FB.initializeFirestore(app, {}); }
    FB.setPersistence(auth, FB.browserLocalPersistence).catch(()=>{});
    FB.onAuthStateChanged(auth, async u=>{
      unsubs.forEach(f=>f()); unsubs=[];
      if(!u){ C.user=null; H.onUser && H.onUser(null); return; }
      let nome = '';
      try{ const s = await FB.getDoc(FB.doc(db,'usuarios',u.uid)); if(s.exists()) nome = s.data().nome||''; }catch(e){}
      C.user = { uid:u.uid, email:u.email, nome };
      H.onUser && H.onUser(C.user);
      unsubs.push(FB.onSnapshot(FB.collection(db,'baixas'+SUF), {includeMetadataChanges:true}, snap=>{
        const map = {}; let pend=0;
        snap.forEach(d=>{ const v=d.data(); map[d.id]=v; if(d.metadata.hasPendingWrites) pend++; });
        C.pending = pend; C.ready = true;
        H.onBaixas && H.onBaixas(map, snap.metadata.fromCache);
        H.onStatus && H.onStatus();
      }, err=>{ H.onStatus && H.onStatus('Erro de acesso ao banco: '+err.code); }));
      unsubs.push(FB.onSnapshot(FB.collection(db,'naoexec'+SUF), snap=>{ const m={}; snap.forEach(d=>m[d.id]=d.data()); H.onNE && H.onNE(m); }, ()=>{}));
      unsubs.push(FB.onSnapshot(FB.collection(db,'correcoes'+SUF), snap=>{ const m={}; snap.forEach(d=>m[d.id]=d.data()); H.onCorr && H.onCorr(m); }, ()=>{}));
      try{ const a=await FB.getDoc(FB.doc(db,'admins',u.uid)); C.isAdmin=a.exists(); }catch(e){ C.isAdmin=false; }
      if(MW){ const u2=C.watchMelhorias(MW); if(u2) unsubs.push(u2); }
      C.retryMelhorias().then(n=>{ if(n&&H.onStatus) H.onStatus(n+' ponto(s) de melhoria que estavam guardados no aparelho foram enviados.'); }).catch(()=>{});
      unsubs.push(FB.onSnapshot(FB.doc(db,'config','torquimetros'), s=>{ if(s.exists() && H.onTm) H.onTm(s.data().lista||[]); }, ()=>{}));
    });
  }

  // ---------------- API ----------------
  C.init = function(handlers){
    H = handlers||{};
    if(C.mode==='firebase'){ fbInit(); }
    else {
      const u = JSON.parse(localStorage.getItem(UK)||'null'); C.user=u; C.ready=true;
      setTimeout(()=>{ H.onUser && H.onUser(u); if(u) demoEmit(); },0);
      window.addEventListener('storage', e=>{ if(e.key===DK && C.user){ demoEmit(); MW&&MW(dLoad().melh||{}); } });
    }
  };
  C.login = async function(email, pass){
    email=String(email||'').trim().toLowerCase();
    if(C.mode==='firebase'){ await FB.signInWithEmailAndPassword(auth, email, pass); return; }
    if(!email) throw new Error('Informe o e-mail');
    const o=dLoad(); const nome=(o.users[email]||{}).nome||'';
    C.user={uid:email,email,nome}; localStorage.setItem(UK,JSON.stringify(C.user)); H.onUser&&H.onUser(C.user); demoEmit();
  };
  C.logout = async function(){ if(C.mode==='firebase') await FB.signOut(auth); else { localStorage.removeItem(UK); C.user=null; H.onUser&&H.onUser(null); } };
  C.resetPass = async function(email){ if(C.mode==='firebase') await FB.sendPasswordResetEmail(auth, String(email).trim()); };
  C.setNome = async function(nome){
    C.user.nome=nome;
    if(C.mode==='firebase') await FB.setDoc(FB.doc(db,'usuarios',C.user.uid), {nome, email:C.user.email}, {merge:true});
    else { const o=dLoad(); o.users[C.user.email]={nome}; dSave(o); localStorage.setItem(UK,JSON.stringify(C.user)); }
  };
  const stamp = ()=> C.mode==='firebase'? FB.serverTimestamp() : new Date().toISOString();
  C.setBaixa = function(item, v, origem){
    const data = Object.assign({}, v, { item:Number(item), por:C.user?C.user.email:'', origem:origem||'', upd:stamp() });
    Object.keys(data).forEach(k=>{ if(data[k]===undefined) delete data[k]; });
    const log = { cwa:CWAID, item:Number(item), acao:'baixa', por:data.por, origem:data.origem, quando:stamp(), dados:v };
    if(C.mode==='firebase'){
      return Promise.all([ FB.setDoc(FB.doc(db,'baixas'+SUF,String(item)), data), FB.addDoc(FB.collection(db,'historico'), log) ]);
    }
    const o=dLoad(); o.baixas[String(item)]=data; o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  C.delBaixa = function(item, origem){
    const log = { cwa:CWAID, item:Number(item), acao:'desfeita', por:C.user?C.user.email:'', origem:origem||'', quando:stamp() };
    if(C.mode==='firebase') return Promise.all([ FB.deleteDoc(FB.doc(db,'baixas'+SUF,String(item))), FB.addDoc(FB.collection(db,'historico'), log) ]);
    const o=dLoad(); delete o.baixas[String(item)]; o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  // conferência / correção de juntas pendentes (feita no campo ou no escritório)
  C.setCorr = function(item, v, origem){
    const data = Object.assign({}, v, { item:Number(item), por:C.user?C.user.email:'', nome:C.user?C.user.nome:'', origem:origem||'', quando:stamp() });
    Object.keys(data).forEach(k=>{ if(data[k]===undefined) delete data[k]; });
    const log = { cwa:CWAID, item:Number(item), acao:'correcao', por:data.por, origem:data.origem, quando:stamp(), dados:v };
    if(C.mode==='firebase') return Promise.all([ FB.setDoc(FB.doc(db,'correcoes'+SUF,String(item)), data), FB.addDoc(FB.collection(db,'historico'), log) ]);
    const o=dLoad(); o.corr=o.corr||{}; o.corr[String(item)]=Object.assign(data,{quando:new Date().toISOString()}); o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  C.delCorr = function(item, origem){
    const log = { cwa:CWAID, item:Number(item), acao:'correcao desfeita', por:C.user?C.user.email:'', origem:origem||'', quando:stamp() };
    if(C.mode==='firebase') return Promise.all([ FB.deleteDoc(FB.doc(db,'correcoes'+SUF,String(item))), FB.addDoc(FB.collection(db,'historico'), log) ]);
    const o=dLoad(); if(o.corr) delete o.corr[String(item)]; o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  // não execução justificada (peça prevista que não será executada – fica no sistema e no 3D, só muda a classificação)
  C.setNE = function(item, motivo, origem){
    const data={ item:Number(item), motivo:String(motivo||''), por:C.user?C.user.email:'', nome:C.user?C.user.nome:'', origem:origem||'', quando:stamp() };
    const log={ cwa:CWAID, item:Number(item), acao:'não execução justificada', por:data.por, origem:data.origem, quando:stamp(), dados:{motivo:data.motivo} };
    if(C.mode==='firebase') return Promise.all([ FB.setDoc(FB.doc(db,'naoexec'+SUF,String(item)),data), FB.addDoc(FB.collection(db,'historico'),log) ]);
    const o=dLoad(); o.ne=o.ne||{}; o.ne[String(item)]=Object.assign(data,{quando:new Date().toISOString()}); o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  C.delNE = function(item, origem){
    const log={ cwa:CWAID, item:Number(item), acao:'justificativa de não execução desfeita', por:C.user?C.user.email:'', origem:origem||'', quando:stamp() };
    if(C.mode==='firebase') return Promise.all([ FB.deleteDoc(FB.doc(db,'naoexec'+SUF,String(item))), FB.addDoc(FB.collection(db,'historico'),log) ]);
    const o=dLoad(); if(o.ne) delete o.ne[String(item)]; o.log.push(log); dSave(o); setTimeout(demoEmit,0); return Promise.resolve();
  };
  // nomes dos usuários cadastrados (para inspetor / executante)
  C.listUsers = async function(){
    if(C.mode==='firebase'){ const q=await FB.getDocs(FB.collection(db,'usuarios')); const out=[]; q.forEach(d=>{ const v=d.data(); if(v.nome) out.push(v.nome); }); return out; }
    const o=dLoad(); return Object.values(o.users||{}).map(u=>u.nome).filter(Boolean);
  };
  // número sequencial de relatório (0001, 0002…) – contador único no banco
  C.nextRel = async function(minimo){
    const fmt=n=>String(n).padStart(4,'0');
    if(C.mode==='firebase'){
      const ref=FB.doc(db,'config','relatorios'+SUF);
      const n=await FB.runTransaction(db, async tx=>{ const s=await tx.get(ref); const u=Math.max(s.exists()?(s.data().ultimo||0):0, minimo||0)+1; tx.set(ref,{ultimo:u, upd:FB.serverTimestamp(), por:C.user?C.user.email:''}); return u; });
      return fmt(n);
    }
    const o=dLoad(); o.relSeq=Math.max(o.relSeq||0, minimo||0)+1; dSave(o); return fmt(o.relSeq);
  };
  C.resetRel = async function(n){
    if(C.mode==='firebase') return FB.setDoc(FB.doc(db,'config','relatorios'+SUF),{ultimo:n||0, upd:FB.serverTimestamp(), por:C.user?C.user.email:'', reiniciado:true});
    const o=dLoad(); o.relSeq=n||0; dSave(o);
  };
  // ---------------- NUMERAÇÃO CENTRAL POR ÁREA (30/12/2026) ----------------
  // relseq/{AREA}-{TIPO} = contador da área (todas as CWAs da área usam o mesmo); relatorios/{nº} = histórico de emissão (não se apaga).
  const RDK='indux_demo_rel_v1';
  const rLoad=()=>{ try{ return JSON.parse(localStorage.getItem(RDK))||{seq:{},rel:{}}; }catch(e){ return {seq:{},rel:{}}; } };
  const rSave=o=>localStorage.setItem(RDK,JSON.stringify(o));
  const rFmt=(cod,tipo,n)=>cod+'-'+tipo+'-'+String(n).padStart(4,'0');
  // o=minimo (maior nº já usado nas baixas desta CWA), legSufs (CWAs da área com contador antigo), cwa, local
  C.nextRelArea = async function(cod, tipo, o){ o=o||{};
    const quem={ por:C.user?C.user.email:'', nome:C.user?C.user.nome||'':'' };
    if(C.mode==='firebase'){
      const sref=FB.doc(db,'relseq',cod+'-'+tipo);
      return await FB.runTransaction(db, async tx=>{
        const s=await tx.get(sref); let base=s.exists()? (s.data().ultimo||0) : 0;
        if(!s.exists()){ for(const suf of (o.legSufs||[])){ try{ const l=await tx.get(FB.doc(db,'config','relatorios'+suf)); if(l.exists()) base=Math.max(base,l.data().ultimo||0); }catch(e){} } }
        let n=Math.max(base, o.minimo||0)+1, num=rFmt(cod,tipo,n);
        for(let k=0;k<50;k++){ const ex=await tx.get(FB.doc(db,'relatorios',num)); if(!ex.exists()) break; n++; num=rFmt(cod,tipo,n); }   // nunca reutiliza nº já emitido
        tx.set(sref,{ ultimo:n, area:cod, tipo, upd:FB.serverTimestamp(), por:quem.por });
        tx.set(FB.doc(db,'relatorios',num),{ numero:num, area:cod, tipo, seq:n, cwa:o.cwa||CWAID, local:o.local||'', status:'emitido', emitido:FB.serverTimestamp(), por:quem.por, nome:quem.nome, origem:o.origem||'' });
        return num; });
    }
    const x=rLoad(), k=cod+'-'+tipo; let n=Math.max(x.seq[k]||0, o.minimo||0)+1; while(x.rel[rFmt(cod,tipo,n)]) n++;
    const num=rFmt(cod,tipo,n); x.seq[k]=n; x.rel[num]={ numero:num, area:cod, tipo, seq:n, cwa:o.cwa||CWAID, local:o.local||'', status:'emitido', emitido:new Date().toISOString(), por:quem.por, nome:quem.nome, origem:o.origem||'' }; rSave(x); return num;
  };
  // registra nºs que já existem (ex.: renumeração 0717 → 0416) sem gerar novos; ajusta o contador da área
  C.registrarRel = async function(cod, tipo, lista, o){ o=o||{};
    const quem={ por:C.user?C.user.email:'', nome:C.user?C.user.nome||'':'' };
    if(C.mode==='firebase'){
      const sref=FB.doc(db,'relseq',cod+'-'+tipo);
      return await FB.runTransaction(db, async tx=>{
        const s=await tx.get(sref); const atual=s.exists()?(s.data().ultimo||0):0; const novos=[];
        for(const r of lista){ const ex=await tx.get(FB.doc(db,'relatorios',r.numero)); if(!ex.exists()) novos.push(r); }
        const mx=Math.max(atual,...lista.map(r=>r.seq||0));
        if(mx!==atual) tx.set(sref,{ ultimo:mx, area:cod, tipo, upd:FB.serverTimestamp(), por:quem.por });
        novos.forEach(r=>tx.set(FB.doc(db,'relatorios',r.numero),{ numero:r.numero, area:cod, tipo, seq:r.seq, cwa:o.cwa||CWAID, local:o.local||'', status:'emitido', emitido:FB.serverTimestamp(), por:quem.por, nome:quem.nome, origem:r.origem||'' }));
        return novos.length; });
    }
    const x=rLoad(), k=cod+'-'+tipo; let c=0; lista.forEach(r=>{ if(!x.rel[r.numero]){ x.rel[r.numero]={ numero:r.numero, area:cod, tipo, seq:r.seq, cwa:o.cwa||CWAID, local:o.local||'', status:'emitido', emitido:new Date().toISOString(), por:quem.por, nome:quem.nome, origem:r.origem||'' }; c++; } x.seq[k]=Math.max(x.seq[k]||0,r.seq||0); }); rSave(x); return c;
  };
  C.relSeqs = async function(){ if(C.mode==='firebase'){ const q=await FB.getDocs(FB.collection(db,'relseq')); const m={}; q.forEach(d=>m[d.id]=d.data()); return m; } const x=rLoad(); const m={}; Object.entries(x.seq).forEach(([k,v])=>m[k]={ultimo:v}); return m; };
  C.relLista = async function(){ if(C.mode==='firebase'){ const q=await FB.getDocs(FB.collection(db,'relatorios')); const L=[]; q.forEach(d=>L.push(d.data())); return L; } return Object.values(rLoad().rel); };
  C.legadoSeqs = async function(sufs){ const m={}; if(C.mode!=='firebase') return m; for(const suf of sufs){ try{ const s=await FB.getDoc(FB.doc(db,'config','relatorios'+suf)); if(s.exists()) m[suf]=s.data().ultimo||0; }catch(e){} } return m; };
  // cancelar / substituir: o nº nunca volta a ser usado; fica o motivo e quem fez (só administrador)
  C.statusRel = async function(numero, status, motivo, subst){
    const d={ status, motivo:motivo||'', substituidoPor:subst||'', alterPor:C.user?C.user.email:'', alterNome:C.user?C.user.nome||'':'' };
    if(C.mode==='firebase'){ d.alterQuando=FB.serverTimestamp(); return FB.setDoc(FB.doc(db,'relatorios',numero), d, {merge:true}); }
    const x=rLoad(); x.rel[numero]=Object.assign(x.rel[numero]||{numero}, d, {alterQuando:new Date().toISOString()}); rSave(x); return Promise.resolve();
  };
  // ---------------- ORGANIZAÇÃO DOS RELATÓRIOS JÁ EMITIDOS POR ÁREA (30/12/2026) ----------------
  // lê as baixas de todas as CWAs (antigo e reforço) para montar a sequência única de cada área
  C.baixasDe = async function(sufs){ const out={};
    for(const suf of sufs){
      if(C.mode==='firebase'){ const q=await FB.getDocs(FB.collection(db,'baixas'+suf)); const m={}; q.forEach(d=>m[d.id]=d.data()); out[suf]=m; }
      else { try{ out[suf]=(JSON.parse(localStorage.getItem('torque_demo_cloud_v1'+suf))||{}).baixas||{}; }catch(e){ out[suf]={}; } }
    } return out; };
  // plano = [{area,tipo,ultimo, rels:[{numero,seq,cwa,local,antes,primeira}], troca:[{suf,item,r}], velhos:[numero]}]
  C.aplicarOrganizacao = async function(plano){
    const quem={ por:C.user?C.user.email:'', nome:C.user?C.user.nome||'':'' };
    if(C.mode==='firebase'){
      const ops=[];
      plano.forEach(p=>{
        p.troca.forEach(t=>ops.push(b=>b.set(FB.doc(db,'baixas'+t.suf,String(t.item)),{ r:t.r, rAntes:t.antes, rReorg:FB.serverTimestamp() },{merge:true})));
        p.rels.forEach(r=>ops.push(b=>b.set(FB.doc(db,'relatorios',r.numero),{ numero:r.numero, area:p.area, tipo:p.tipo, seq:r.seq, cwa:r.cwa, local:r.local||'', status:'emitido', emitido:FB.serverTimestamp(), primeiraBaixa:r.primeira||'', por:quem.por, nome:quem.nome, origem:'organizado por área em 30/12/2026 (antes: '+r.antes.join(', ')+')' })));
        p.velhos.forEach(n=>ops.push(b=>b.set(FB.doc(db,'relatorios',n),{ status:'substituido', motivo:'renumeração por área em 30/12/2026', alterPor:quem.por, alterNome:quem.nome, alterQuando:FB.serverTimestamp() },{merge:true})));
        ops.push(b=>b.set(FB.doc(db,'relseq',p.area+'-'+p.tipo),{ ultimo:p.ultimo, area:p.area, tipo:p.tipo, upd:FB.serverTimestamp(), por:quem.por, reorganizado:true }));
      });
      for(let i=0;i<ops.length;i+=400){ const b=FB.writeBatch(db); ops.slice(i,i+400).forEach(f=>f(b)); await b.commit(); }
      await FB.addDoc(FB.collection(db,'historico'),{ cwa:'todas', acao:'numeração de relatórios organizada por área', por:quem.por, quando:FB.serverTimestamp(), dados:{ areas:plano.map(p=>({area:p.area,total:p.rels.length})) } });
      return ops.length;
    }
    const x=rLoad();
    plano.forEach(p=>{
      p.troca.forEach(t=>{ const k='torque_demo_cloud_v1'+t.suf; const o=JSON.parse(localStorage.getItem(k)||'{"baixas":{}}'); if(o.baixas&&o.baixas[t.item]){ o.baixas[t.item].r=t.r; o.baixas[t.item].rAntes=t.antes; } localStorage.setItem(k,JSON.stringify(o)); });
      p.velhos.forEach(n=>{ if(x.rel[n]) Object.assign(x.rel[n],{status:'substituido',motivo:'renumeração por área em 30/12/2026'}); });
      p.rels.forEach(r=>{ x.rel[r.numero]={ numero:r.numero, area:p.area, tipo:p.tipo, seq:r.seq, cwa:r.cwa, local:r.local||'', status:'emitido', emitido:new Date().toISOString(), primeiraBaixa:r.primeira||'', por:quem.por, nome:quem.nome, origem:'organizado por área em 30/12/2026 (antes: '+r.antes.join(', ')+')' }; });
      x.seq[p.area+'-'+p.tipo]=p.ultimo; });
    rSave(x); setTimeout(demoEmit,0); return 1;
  };
  // ---------------- PONTOS DE MELHORIA (inspetores relatam dificuldade + solução; todas as CWAs numa coleção só) ----------------
  let MW=null;
  C.watchMelhorias = function(cb){ MW=cb;
    if(C.mode==='firebase'){ if(!db||!C.user) return; return FB.onSnapshot(FB.collection(db,'melhorias'), snap=>{ C.melErr=null; const m={}; snap.forEach(d=>m[d.id]=d.data()); MW&&MW(m); }, err=>{ C.melErr=err.code||err.message; MW&&MW(null,C.melErr); }); }
    setTimeout(()=>{ MW&&MW(dLoad().melh||{}); },0);
  };
  const MPK='mel_pend_v1';
  const mpLoad=()=>{ try{ return JSON.parse(localStorage.getItem(MPK)||'[]'); }catch(e){ return []; } };
  const mpSave=l=>{ try{ localStorage.setItem(MPK,JSON.stringify(l)); }catch(e){} };
  C.melPendentes=()=>mpLoad().length;
  C.retryMelhorias = async function(){ if(C.mode!=='firebase'||!C.user) return 0; const L=mpLoad(); if(!L.length) return 0; const rest=[]; let ok=0;
    for(const d of L){ try{ d.por=C.user.email; d.nome=d.nome||C.user.nome; d.quando=stamp(); await FB.setDoc(FB.doc(db,'melhorias',d.id), d); ok++; }catch(e){ C.melErr=e.code||e.message; rest.push(d); } }
    mpSave(rest); return ok; };
  C.addMelhoria = function(o){
    const id=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);
    const data=Object.assign({ id, cwa:CWAID, status:'nova', resp:'' }, o, { por:C.user?C.user.email:'', nome:C.user?C.user.nome:'', quando:stamp() });
    Object.keys(data).forEach(k=>{ if(data[k]===undefined) delete data[k]; });
    if(C.mode==='firebase'){
      const keep=()=>{ const l=mpLoad(); if(!l.some(x=>x.id===id)){ const c=Object.assign({},data); delete c.quando; l.push(c); mpSave(l); } };
      const t=new Promise((_,no)=>setTimeout(()=>no(Object.assign(new Error('sem resposta do servidor'),{code:'timeout'})),12000));
      return Promise.race([FB.setDoc(FB.doc(db,'melhorias',id), data), t]).catch(e=>{ keep(); C.melErr=e.code||e.message; e.guardado=true; throw e; });
    }
    const x=dLoad(); x.melh=x.melh||{}; x.melh[id]=Object.assign(data,{quando:new Date().toISOString()}); dSave(x); setTimeout(()=>MW&&MW(dLoad().melh||{}),0); return Promise.resolve();
  };
  C.updMelhoria = function(id, patch){
    const data=Object.assign({}, patch, { respPor:C.user?C.user.nome||C.user.email:'', respQuando:stamp() });
    if(C.mode==='firebase') return FB.setDoc(FB.doc(db,'melhorias',id), data, {merge:true});
    const x=dLoad(); x.melh=x.melh||{}; x.melh[id]=Object.assign(x.melh[id]||{}, data, {respQuando:new Date().toISOString()}); dSave(x); setTimeout(()=>MW&&MW(dLoad().melh||{}),0); return Promise.resolve();
  };
  C.delMelhoria = function(id){
    if(C.mode==='firebase') return FB.deleteDoc(FB.doc(db,'melhorias',id));
    const x=dLoad(); if(x.melh) delete x.melh[id]; dSave(x); setTimeout(()=>MW&&MW(dLoad().melh||{}),0); return Promise.resolve();
  };
  C.setTm = function(lista){
    if(C.mode==='firebase') return FB.setDoc(FB.doc(db,'config','torquimetros'), { lista, upd:stamp(), por:C.user?C.user.email:'' });
    const o=dLoad(); o.tm=lista; dSave(o); return Promise.resolve();
  };
})();
