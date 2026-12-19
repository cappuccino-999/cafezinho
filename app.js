(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  var FIRST_ISO = "2026-01-01T00:00:00-03:00";   // o histórico começa em jan/2026
  var FIRST_YEAR = 2026;
  var DAILY_LIMIT = 20;     // máximo de xícaras por dia
  var MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
  var $ = function (id) { return document.getElementById(id); };

  var sb = null;            // cliente do Supabase
  var me = null;            // id do usuário logado
  var profiles = {};        // id -> nome exibido
  var avatars = {};         // id -> foto (data URL)
  var byUser = {};          // id -> [{id, t}] em ordem cronológica
  var loaded = false;
  var lastLoad = 0;         // última vez que os dados foram baixados
  var inflight = 0;
  var period = "day";
  var authMode = "login";
  var authBusy = false;
  var d0 = new Date();
  var viewY = d0.getFullYear(), viewM = d0.getMonth(), selDay = null;

  /* ---------- utilidades (só textContent: nada de innerHTML) ---------- */
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  }
  function initial(name) {
    var c = Array.from(name || "")[0];
    return c ? c.toUpperCase() : "☕";
  }
  function setAvatar(box, name, url, blank) {
    box.textContent = "";
    if (url) { var im = document.createElement("img"); im.alt = ""; im.src = url; box.appendChild(im); }
    else box.textContent = blank ? "" : initial(name);
  }
  function dayCount(list, t) {
    var d = new Date(t), rg = dayRange(d.getFullYear(), d.getMonth(), d.getDate());
    return list.filter(function (x) { return x.t >= rg[0] && x.t < rg[1]; }).length;
  }
  var mugEl = document.querySelector(".mug-img"), MUG_SRC = mugEl ? mugEl.getAttribute("src") : "img/caneca.png";
  function fillMug(host, name, url) {
    host.textContent = "";
    var ph = el("div", "mug-photo"); setAvatar(ph, name, url);
    var im = el("img", "mug-img"); im.alt = ""; im.src = MUG_SRC;
    host.appendChild(ph); host.appendChild(im);
  }
  function mugAvatar(name, url) { var h = el("div", "mugav"); fillMug(h, name, url); return h; }
  var stT1 = null, stT2 = null;
  function setStatus(t, ok) {
    var s = $("status");
    clearTimeout(stT1); clearTimeout(stT2);
    if (!t) { s.hidden = true; return; }
    s.textContent = t; s.className = ok ? "ok" : ""; s.style.opacity = "1"; s.hidden = false;
    stT1 = setTimeout(function () {
      s.style.opacity = "0";
      stT2 = setTimeout(function () { s.hidden = true; }, 700);
    }, 5000);
  }
  function startOf(p) {
    var d = new Date(); d.setHours(0, 0, 0, 0);
    if (p === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (p === "month") d.setDate(1);
    if (p === "year") d.setMonth(0, 1);
    return d.getTime();
  }
  function count(ts, p) { var s = startOf(p), n = 0; for (var i = 0; i < ts.length; i++) if (ts[i] >= s) n++; return n; }
  function fmt(t) { return new Date(t).toLocaleDateString("pt-BR"); }
  function lastTxt(ts) {
    if (!ts.length) return "sem registros";
    var d = new Date(ts[ts.length - 1]);
    var dm = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    var hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return "último: " + dm + " às " + hm;
  }
  function times(list) { return list.map(function (x) { return x.t; }); }
  function byT(a, b) { return a.t - b.t; }
  function nameOf(id) { return profiles[id] || (id === me ? "Você" : "Amigo"); }
  function myList() { return byUser[me] || (byUser[me] = []); }
  function dayRange(y, m, d) { return [new Date(y, m, d).getTime(), new Date(y, m, d + 1).getTime()]; }
  function errMsg(e) {
    var m = (e && e.message) || "";
    if (/Limite de/i.test(m)) return "Limite de " + DAILY_LIMIT + " xícaras por dia atingido.";
    if (e && (e.status === 401 || /JWT|expired/i.test(m))) return "Sua sessão expirou. Entre de novo.";
    if (e && e.status === 429) return "Muitas tentativas. Aguarde um pouco.";
    return "Não consegui salvar. Tente de novo.";
  }

  /* ---------- calendário ---------- */
  function calendar(ts, y, m, pick, prof) {
    var now = new Date();
    if (y === undefined) { y = now.getFullYear(); m = now.getMonth(); }
    var per = {};
    ts.forEach(function (t) { var d = new Date(t); if (d.getFullYear() === y && d.getMonth() === m) per[d.getDate()] = (per[d.getDate()] || 0) + 1; });
    var g = el("div", "cal" + (prof ? " prof" : ""));
    ["S", "T", "Q", "Q", "S", "S", "D"].forEach(function (l) { g.appendChild(el("div", "dow", l)); });
    var first = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
    var endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    for (var i = 0; i < first; i++) g.appendChild(el("div", "day off"));
    for (var d = 1; d <= n; d++) {
      var c = per[d] || 0, rg = dayRange(y, m, d), fut = rg[0] >= endToday;
      var isToday = y === now.getFullYear() && m === now.getMonth() && d === now.getDate();
      var cls = "day " + (fut ? "fut" : "past"), bean = false;
      if (isToday) cls += " stain";
      else if (!fut && c > 0) { cls += c >= 3 ? " b3" : c === 2 ? " b2" : " b1"; bean = true; }
      if (pick && !fut) cls += " pick";
      if (pick && selDay === rg[0]) cls += " sel";
      var cell = el("div", cls);
      if (pick && !fut) cell.dataset.d = String(d);
      if (bean) cell.setAttribute("aria-label", "Dia " + d + ": " + c + (c === 1 ? " xícara" : " xícaras"));
      else cell.textContent = d;
      g.appendChild(cell);
    }
    return g;
  }
  var rkView = {};          // mês exibido no calendário de cada amigo (ranking)
  function calCard(id, ts) {
    var nw = new Date(), v = rkView[id] || (rkView[id] = { y: nw.getFullYear(), m: nw.getMonth() });
    var card = el("div", "cal-card"), nav = el("div", "calnav"), host = el("div", "");
    var prev = el("button", ""), next = el("button", "nx"), ttl = el("span", "");
    prev.type = "button"; next.type = "button";
    prev.setAttribute("aria-label", "Mês anterior"); next.setAttribute("aria-label", "Próximo mês");
    function draw() {
      ttl.textContent = MESES[v.m] + " " + v.y;
      host.textContent = ""; host.appendChild(calendar(ts, v.y, v.m, false, true));
      next.disabled = v.y === nw.getFullYear() && v.m === nw.getMonth();
      prev.disabled = v.y <= FIRST_YEAR && v.m <= 0;
    }
    prev.onclick = function () { v.m--; if (v.m < 0) { v.m = 11; v.y--; } draw(); };
    next.onclick = function () { v.m++; if (v.m > 11) { v.m = 0; v.y++; } draw(); };
    nav.appendChild(prev); nav.appendChild(ttl); nav.appendChild(next);
    card.appendChild(nav); card.appendChild(host); draw();
    return card;
  }
  function setVoltar() {
    var n = new Date(), du = $("dayundo"), ehHoje = false;
    if (selDay !== null) { var s0 = new Date(selDay); ehHoje = s0.getFullYear() === n.getFullYear() && s0.getMonth() === n.getMonth() && s0.getDate() === n.getDate(); }
    du.hidden = (selDay === null || ehHoje) && viewY === n.getFullYear() && viewM === n.getMonth();
    du.onclick = function () { var h = new Date(); viewY = h.getFullYear(); viewM = h.getMonth(); selDay = null; render(); };
  }
  function renderEdit() {
    var box = $("dayedit"); box.textContent = "";
    if (selDay === null) { box.hidden = true; setVoltar(); return; }
    box.hidden = false;
    var d = new Date(selDay), rg = dayRange(d.getFullYear(), d.getMonth(), d.getDate());
    var inDay = myList().filter(function (x) { return x.t >= rg[0] && x.t < rg[1]; });
    var minus = el("button", "", "−"), plus = el("button", "", "+");
    minus.setAttribute("aria-label", "Remover uma xícara");
    plus.setAttribute("aria-label", "Adicionar uma xícara");
    minus.onclick = function () { if (inDay.length) delCup(inDay[inDay.length - 1]); };
    plus.onclick = function () {
      var now = new Date();
      var same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      addCup(same ? Date.now() : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime());
    };
    box.appendChild(el("div", "t", "Dia " + fmt(rg[0]) + " · xícaras registradas"));
    box.appendChild(minus); box.appendChild(el("div", "n", String(inDay.length))); box.appendChild(plus);
    setVoltar();
  }

  /* ---------- desenho da tela ---------- */
  function render() {
    if (!me) return;
    var mine = times(myList()), nw = new Date();
    $("me").textContent = nameOf(me);
    setAvatar($("av"), profiles[me], avatars[me], true);
    $("sw").textContent = count(mine, "week"); $("sm").textContent = count(mine, "month"); $("st").textContent = mine.length;
    $("undo").hidden = !mine.length;
    $("bigd").textContent = count(mine, "day");
    var mc = $("mycal"); mc.textContent = ""; mc.appendChild(calendar(mine, viewY, viewM, true, true));
    $("calttl").textContent = MESES[viewM] + " " + viewY;
    $("nextm").disabled = viewY === nw.getFullYear() && viewM === nw.getMonth();
    $("prevm").disabled = viewY <= FIRST_YEAR && viewM <= 0;
    renderEdit();

    var box = $("rank");
    if (!loaded) { box.className = "msg"; box.textContent = "Carregando…"; return; }
    var ids = Object.keys(profiles);
    if (ids.indexOf(me) < 0) ids.push(me);
    var list = ids.map(function (id) {
      var ts = times(byUser[id] || []);
      return { id: id, ts: ts, n: count(ts, period) };
    }).sort(function (a, b) { return b.n - a.n || (a.ts[0] || 9e15) - (b.ts[0] || 9e15); });
    box.className = ""; box.textContent = "";
    var max = Math.max(1, list[0].n), medals = ["🥇", "🥈", "🥉"];
    list.forEach(function (u, i) {
      var row = el("div", "rk"), ln = el("div", "line");
      ln.appendChild(el("div", "pos", u.n > 0 && i < 3 ? medals[i] : String(i + 1)));
      ln.appendChild(mugAvatar(profiles[u.id], avatars[u.id]));
      var info = el("div", "info");
      var nm = el("b", "", nameOf(u.id)); if (u.id === me) nm.appendChild(el("span", "you", " (você)")); info.appendChild(nm);
      info.appendChild(el("small", "", lastTxt(u.ts)));
      ln.appendChild(info); ln.appendChild(el("div", "cnt", String(u.n)));
      row.appendChild(ln);
      if (period === "month") row.appendChild(calCard(u.id, u.ts));
      else { var tr = el("div", "track"), f = el("div", "fill"); f.style.width = (u.n / max * 100) + "%"; tr.appendChild(f); row.appendChild(tr); }
      box.appendChild(row);
    });
  }

  /* ---------- dados ---------- */
  async function loadAll() {
    if (!sb || !me) return;
    try {
      var rows = [], from = 0, size = 1000;
      for (;;) {   // o Supabase devolve no máximo 1000 linhas por pedido
        var r = await sb.from("cups").select("id,user_id,drunk_at").gte("drunk_at", FIRST_ISO)
          .order("drunk_at", { ascending: true }).order("id", { ascending: true }).range(from, from + size - 1);
        if (r.error) throw r.error;
        rows = rows.concat(r.data);
        if (r.data.length < size) break;
        from += size;
      }
      var p = await sb.from("profiles").select("id,display_name,avatar");
      if (p.error) throw p.error;
      if (inflight > 0) return;          // há gravação em andamento: não sobrescrever
      var map = {}, avs = {}; p.data.forEach(function (x) { map[x.id] = x.display_name; if (x.avatar) avs[x.id] = x.avatar; });
      var bu = {};
      rows.forEach(function (x) { (bu[x.user_id] = bu[x.user_id] || []).push({ id: x.id, t: Date.parse(x.drunk_at) }); });
      profiles = map; avatars = avs; byUser = bu; loaded = true; lastLoad = Date.now();
      render();
    } catch (e) {
      if (e && (e.status === 401 || /JWT/i.test(e.message || ""))) { setStatus("Sua sessão expirou. Entre de novo."); sb.auth.signOut(); return; }
      if (!loaded) { var box = $("rank"); box.className = "msg"; box.textContent = "Não consegui carregar os dados."; }
      setStatus("Não consegui atualizar os dados.");
    }
  }
  async function addCup(t) {
    if (!sb || !me) return;
    var list = myList(), item = { id: null, t: t };
    if (dayCount(list, t) >= DAILY_LIMIT) { setStatus("Limite de " + DAILY_LIMIT + " xícaras por dia."); return; }
    list.push(item); list.sort(byT); render(); inflight++;
    var r = await sb.from("cups").insert({ drunk_at: new Date(t).toISOString() }).select("id").single();
    inflight--;
    if (r.error || !r.data) {
      var i = list.indexOf(item); if (i >= 0) list.splice(i, 1);
      render(); setStatus(errMsg(r.error));
    } else item.id = r.data.id;
  }
  async function delCup(item) {
    if (!sb || !me || !item) return;
    if (item.id === null) { setStatus("Aguarde um instante…"); return; }
    var list = myList(), i = list.indexOf(item); if (i < 0) return;
    list.splice(i, 1); render(); inflight++;
    var r = await sb.from("cups").delete().eq("id", item.id);
    inflight--;
    if (r.error) { list.push(item); list.sort(byT); render(); setStatus(errMsg(r.error)); }
  }

  /* ---------- entrar / criar conta / sair ---------- */
  function setErr(t) { var e = $("auth-err"); e.textContent = t || ""; e.hidden = !t; }
  function setEye(on) {
    $("f-pass").type = on ? "text" : "password";
    $("f-pass").classList.toggle("show", on);
    var b = $("eye"); b.setAttribute("aria-pressed", on ? "true" : "false"); b.setAttribute("aria-label", on ? "Ocultar senha" : "Mostrar senha");
  }
  function setMode(m) {
    authMode = m; setErr("");
    var su = m === "signup";
    document.querySelectorAll("[data-signup]").forEach(function (n) { n.hidden = !su; });
    $("auth-title").textContent = su ? "<criar conta>" : "<entrar>";
    $("auth-sub").textContent = su ? "Crie sua conta com o código de convite que você recebeu." : "Entre na sua conta do Contador de Café.";
    $("auth-btn").textContent = su ? "<criar conta>" : "<entrar>";
    $("auth-ask").textContent = su ? "Já tem conta?" : "Ainda não tem conta?";
    $("auth-toggle").textContent = su ? "Entrar" : "Criar conta";
    $("f-pass").autocomplete = su ? "new-password" : "current-password";
    setEye(false);
  }
  async function onSubmit(e) {
    e.preventDefault();
    if (authBusy) return;
    setErr("");
    var email = $("f-email").value.trim(), pw = $("f-pass").value;
    if (!email || !pw) { setErr("Preencha o e-mail e a senha."); return; }
    var su = authMode === "signup", name = "", invite = "";
    if (su) {
      name = $("f-name").value.trim(); invite = $("f-invite").value.trim();
      var len = Array.from(name).length;
      if (len < 2 || len > 20) { setErr("O nome de usuário deve ter de 2 a 20 caracteres."); return; }
      if (pw.length < 8) { setErr("A senha deve ter pelo menos 8 caracteres."); return; }
      if (!invite) { setErr("Informe o código de convite."); return; }
    }
    authBusy = true; $("auth-btn").disabled = true;
    try {
      var r = su
        ? await sb.auth.signUp({ email: email, password: pw, options: { data: { display_name: name, invite: invite } } })
        : await sb.auth.signInWithPassword({ email: email, password: pw });
      if (r.error) {
        if (r.error.status === 429) setErr("Muitas tentativas. Aguarde alguns minutos.");
        else setErr(su ? "Não foi possível criar a conta. Confira o código de convite, o nome de usuário e se o e-mail já não tem conta."
                       : "E-mail ou senha incorretos.");
      } else if (su && !r.data.session) {
        setMode("login"); setErr("Conta criada. Confirme pelo e-mail que enviamos e depois entre.");
      } else if (r.data.session) {
        $("f-pass").value = ""; $("f-invite").value = "";
        onSession(r.data.session);
      }
    } catch (x) { setErr("Sem conexão. Tente de novo."); }
    authBusy = false; $("auth-btn").disabled = false;
  }

  function showAuth() {
    document.body.classList.remove("pf", "cf"); document.body.classList.add("st"); $("v-auth").hidden = false; $("v-home").hidden = true; $("v-perfil").hidden = true; $("v-config").hidden = true; $("nav").hidden = true;
  }
  function route() {
    if (!me) return;
    var h = location.hash, v = h === "#perfil" ? "perfil" : h === "#config" ? "config" : "home";
    var nv = v === "config" ? "perfil" : v;
    $("v-auth").hidden = true; $("nav").hidden = false;
    $("v-home").hidden = v !== "home"; $("v-perfil").hidden = v !== "perfil"; $("v-config").hidden = v !== "config";
    document.querySelectorAll("nav a").forEach(function (a) {
      if (a.getAttribute("href") === "#" + nv) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.body.classList.toggle("pf", v === "perfil"); document.body.classList.toggle("st", v === "home"); document.body.classList.toggle("cf", v === "config");
    if (v === "config") fillConfig();
    window.scrollTo(0, 0);
  }
  function onSession(session) {
    if (session && session.user) {
      if (me === session.user.id) return;
      me = session.user.id; loaded = false; profiles = {}; avatars = {}; byUser = {};
      route(); render(); loadAll();
    } else {
      me = null; loaded = false; profiles = {}; avatars = {}; byUser = {}; selDay = null;
      ["f-name", "f-email", "f-pass", "f-invite"].forEach(function (id) { $(id).value = ""; });
      setMode("login");
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      showAuth();
    }
  }

  /* ---------- configurações da conta ---------- */
  function fillConfig() {
    fillMug($("cfg-av"), profiles[me], avatars[me]);
    $("cfg-name").value = profiles[me] || "";
    $("rm-photo").hidden = !avatars[me];
    $("del-box").hidden = true; $("del-in").value = ""; $("del-go").disabled = true;
  }
  async function saveName() {
    var name = $("cfg-name").value.trim(), len = Array.from(name).length;
    if (len < 2 || len > 20) { setStatus("O nome de usuário deve ter de 2 a 20 caracteres."); return; }
    if (name === profiles[me]) { setStatus("Esse já é o seu nome.", true); return; }
    $("save-name").disabled = true;
    var r = await sb.from("profiles").update({ display_name: name }).eq("id", me);
    $("save-name").disabled = false;
    if (r.error) { setStatus(r.error.code === "23505" ? "Esse nome de usuário já está em uso." : errMsg(r.error)); return; }
    profiles[me] = name; render(); setStatus("Nome atualizado.", true);
  }
  function readPhoto(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 8 * 1024 * 1024) { reject(new Error("tipo")); return; }
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error("leitura")); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("imagem")); };
        img.onload = function () {
          var s = Math.min(img.width, img.height), c = document.createElement("canvas");
          c.width = c.height = 160;
          var x = c.getContext("2d");
          x.fillStyle = "#e8dcd0"; x.fillRect(0, 0, 160, 160);
          x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
          resolve(c.toDataURL("image/jpeg", 0.82));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  async function savePhoto(file) {
    var url;
    try { url = await readPhoto(file); } catch (e) { setStatus("Use uma imagem PNG, JPG ou WebP de até 8 MB."); return; }
    var r = await sb.from("profiles").update({ avatar: url }).eq("id", me);
    if (r.error) { setStatus(errMsg(r.error)); return; }
    avatars[me] = url; fillConfig(); render(); setStatus("Foto atualizada.", true);
  }
  async function removePhoto() {
    var r = await sb.from("profiles").update({ avatar: null }).eq("id", me);
    if (r.error) { setStatus(errMsg(r.error)); return; }
    delete avatars[me]; fillConfig(); render(); setStatus("Foto removida.", true);
  }
  async function deleteAccount() {
    $("del-go").disabled = true;
    var r = await sb.rpc("delete_my_account");
    if (r.error) { $("del-go").disabled = false; setStatus("Não consegui excluir a conta. Tente de novo."); return; }
    await sb.auth.signOut({ scope: "local" });
    setStatus("Conta excluída.", true);
  }

  /* ---------- eventos e partida ---------- */
  // animação do botão: 59 quadros em uma folha (10 colunas x 6 linhas); quadro 0 = xícara parada
  var spr = $("spr"), sprRaf = 0, SPR_N = 59, SPR_FPS = 16;
  function sprFrame(i) { spr.style.backgroundPosition = ((i % 10) * 100 / 9) + "% " + (Math.floor(i / 10) * 100 / 5) + "%"; }
  function sprPlay() {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cancelAnimationFrame(sprRaf);
    var t0 = performance.now();
    (function step(t) {
      var i = Math.floor((t - t0) * SPR_FPS / 1000);
      if (i >= SPR_N) { sprFrame(0); return; }
      sprFrame(i); sprRaf = requestAnimationFrame(step);
    })(t0);
  }
  $("add").onclick = function () { sprPlay(); addCup(Date.now()); };
  $("undo").onclick = function () { var l = myList(); if (l.length) delCup(l[l.length - 1]); };
  $("tabs").onclick = function (e) {
    var b = e.target.closest(".tab"); if (!b) return;
    period = b.dataset.p;
    document.querySelectorAll(".tab").forEach(function (t) { t.setAttribute("aria-selected", t === b ? "true" : "false"); });
    render();
  };
  $("mycal").onclick = function (e) {
    var c = e.target.closest(".day.pick"); if (!c) return;
    var t = new Date(viewY, viewM, +c.dataset.d).getTime();
    selDay = selDay === t ? null : t; render();
  };
  $("prevm").onclick = function () { if (viewY <= FIRST_YEAR && viewM <= 0) return; viewM--; if (viewM < 0) { viewM = 11; viewY--; } selDay = null; render(); };
  $("nextm").onclick = function () {
    var nw = new Date();
    if (viewY === nw.getFullYear() && viewM === nw.getMonth()) return;
    viewM++; if (viewM > 11) { viewM = 0; viewY++; } selDay = null; render();
  };
  $("auth-form").addEventListener("submit", onSubmit);
  $("auth-toggle").onclick = function () { setMode(authMode === "login" ? "signup" : "login"); };
  $("logout").onclick = function () { if (sb) sb.auth.signOut(); };
  $("eye").onclick = function () { setEye($("f-pass").type === "password"); };
  $("pick-photo").onclick = function () { $("file").click(); };
  $("file").onchange = function () { var f = this.files && this.files[0]; this.value = ""; if (f) savePhoto(f); };
  $("rm-photo").onclick = removePhoto;
  $("save-name").onclick = saveName;
  $("del-open").onclick = function () { $("del-box").hidden = false; $("del-in").focus(); };
  $("del-cancel").onclick = function () { $("del-box").hidden = true; $("del-in").value = ""; $("del-go").disabled = true; };
  $("del-in").oninput = function () { $("del-go").disabled = this.value.trim().toUpperCase() !== "EXCLUIR"; };
  $("del-go").onclick = deleteAccount;
  window.addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && me && inflight === 0 && Date.now() - lastLoad > 60000) loadAll(); });
  setInterval(function () { if (me && !document.hidden && inflight === 0 && Date.now() - lastLoad > 110000) loadAll(); }, 120000);

  function fatal(msg) { showAuth(); $("auth-form").hidden = true; $("auth-sub").textContent = msg; $("auth-title").textContent = "Quase lá"; }

  (function boot() {
    var ok = CFG.SUPABASE_URL && CFG.SUPABASE_KEY && !/COLE-AQUI/.test(CFG.SUPABASE_URL + CFG.SUPABASE_KEY);
    if (!window.supabase || !window.supabase.createClient) { fatal("Faltou o arquivo supabase.js na pasta do site. Veja o passo 4 do LEIA-ME."); return; }
    if (!ok) { fatal("Falta preencher o arquivo config.js com os dados do seu projeto no Supabase."); return; }
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    setMode("login");
    sb.auth.onAuthStateChange(function (ev, session) { setTimeout(function () { onSession(session); }, 0); });
    sb.auth.getSession().then(function (r) { onSession(r.data && r.data.session); });
  })();
})();


