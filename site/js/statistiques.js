/* Carte Vélo France — page « Statistiques » (accidents de vélo).

   Données (produites par scripts/construire_donnees.py) :
     data/accidents/national.json   agrégats France, régions, départements, par année
     data/communes/{dep}.json       une ligne compacte par accident (chargé à la demande)

   Filtres synchronisés avec l'adresse : ?region=84&dep=63&ville=63113&arr=&debut=2019&fin=2023
*/
(function () {
  "use strict";

  // Couleurs validées (outil dataviz) : rampe ordinale bleue pour la gravité, du plus grave au moins grave.
  var C_GRAV = ["#0d366b", "#1c5cab", "#3987e5", "#86b6ef", "#c4c8c6"];
  var C_SERIE1 = "#2a78d6", C_SERIE2 = "#eb6834";
  var C_GRILLE = "#e3e8e6", C_TEXTE = "#55636a";

  var etat = {
    nat: null, annees: [], region: "", dep: "", ville: "", arr: "", debut: null, fin: null,
    niveau: "dep", fichiers: {}, graphes: {}, tri: { cle: "parhab", sens: -1 },
    exclure: { 1: false, 2: false, 3: false }   // case « Exclure les valeurs extrêmes » de chaque nuage
  };
  var $ = function (id) { return document.getElementById(id); };
  var fmt0 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
  var fmt1 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var fmt2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function echapper(t) { var d = document.createElement("div"); d.textContent = t == null ? "" : String(t); return d.innerHTML; }
  function somme(t) { return t.reduce(function (s, x) { return s + x; }, 0); }
  function plage(t) { return t.slice(etat.i0, etat.i1 + 1); }
  function nbAnnees() { return etat.i1 - etat.i0 + 1; }
  function nf(v, f) { return v == null || !isFinite(v) ? "indisponible" : (f || fmt0).format(v); }

  // ---------------------------------------------------------------- données

  function charger(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + " : " + r.status); return r.json(); });
  }

  function fichierDep(dep) {
    if (!etat.fichiers[dep]) etat.fichiers[dep] = charger("data/communes/" + dep + ".json");
    return etat.fichiers[dep];
  }

  function depDeCommune(code) {
    if (!code) return "";
    if (code.slice(0, 2) === "2A" || code.slice(0, 2) === "2B") return code.slice(0, 2);
    return code.slice(0, 2) === "97" ? code.slice(0, 3) : code.slice(0, 2);
  }

  /* Même structure que les zones du fichier national, calculée à partir des lignes d'accidents. */
  function agregerLignes(lignes, champs) {
    var lib = etat.nat.libelles, n = etat.annees.length;
    var vide = function () { var t = []; for (var i = 0; i < n; i++) t.push(0); return t; };
    var matrice = function (a, b) {
      var t = []; for (var i = 0; i < n; i++) { var l = []; for (var j = 0; j < a; j++) l.push(b ? new Array(b).fill(0) : 0); t.push(l); } return t;
    };
    var ng = lib.gravite.length;
    var z = { acc: vide(), tues: vide(), hosp: vide(), legers: vide(), indemnes: vide(), nr: vide(),
              vae: matrice(3), grav: matrice(ng), veh: matrice(lib.vehicule.length, ng), traj: matrice(lib.trajet.length),
              situ: matrice(lib.situ.length, ng) };
    var k = {}; champs.forEach(function (c, i) { k[c] = i; });
    lignes.forEach(function (l) {
      var i = etat.annees.indexOf(l[k.an]);
      if (i < 0) return;
      var g = l[k.gravite];
      z.acc[i]++; z.tues[i] += l[k.tues]; z.hosp[i] += l[k.hosp]; z.legers[i] += l[k.legers];
      z.indemnes[i] += l[k.indemnes]; z.nr[i] += l[k.gravite_nr];
      z.grav[i][g]++; z.veh[i][l[k.vehicule]][g]++; z.traj[i][l[k.trajet]]++; z.situ[i][l[k.situ]][g]++;
      var v = k.vae != null ? l[k.vae] : 0;          // 0, ou [cyclistes sur VAE, dont tués, dont hospitalisés]
      if (v) { z.vae[i][0] += v[0]; z.vae[i][1] += v[1]; z.vae[i][2] += v[2]; }
    });
    return z;
  }

  /* Zone sélectionnée : {type, code, nom, z (agrégats), info (pop, km)} — promesse. */
  function zoneCourante() {
    var nat = etat.nat;
    if (etat.ville) {
      return fichierDep(depDeCommune(etat.ville)).then(function (f) {
        var champs = f.accidents.champs, ic = champs.indexOf("com"), ia = champs.indexOf("arr");
        var lignes = f.accidents.lignes.filter(function (l) {
          return l[ic] === etat.ville && (!etat.arr || l[ia] === etat.arr);
        });
        var c = f.communes[etat.ville] || {};
        var nom = (c.n || etat.ville) + (etat.arr ? ", " + nomArrondissement(etat.arr) : "");
        return { type: "ville", code: etat.ville, nom: nom, z: agregerLignes(lignes, champs),
                 info: { pop: etat.arr ? null : c.p, km: etat.arr ? null : (c.km || {}).t }, fichier: f };
      });
    }
    var code = etat.dep ? "D" + etat.dep : etat.region ? "R" + etat.region : "FR";
    var info = nat.zones_info[code] || {};
    return Promise.resolve({ type: code === "FR" ? "FR" : code[0], code: code, nom: info.nom || code, z: nat.zones[code] || null, info: info });
  }

  function nomArrondissement(arr) {
    var n = parseInt(arr.slice(-2), 10);
    return (n === 1 ? "1er" : n + "e") + " arrondissement";
  }

  // ---------------------------------------------------------------- filtres

  function option(sel, valeur, texte) {
    var o = document.createElement("option"); o.value = valeur; o.textContent = texte; sel.appendChild(o);
  }

  function zonesDe(prefixe) {
    var zi = etat.nat.zones_info;
    return Object.keys(zi).filter(function (k) { return k[0] === prefixe; })
      .map(function (k) { return { code: k.slice(1), nom: zi[k].nom, parent: zi[k].parent }; })
      .sort(function (a, b) { return a.nom.localeCompare(b.nom, "fr"); });
  }

  function remplirDeps() {
    var sel = $("f-dep");
    sel.innerHTML = "";
    option(sel, "", "Tous");
    zonesDe("D").filter(function (d) { return !etat.region || d.parent === "R" + etat.region; })
      .forEach(function (d) { option(sel, d.code, d.nom + " (" + d.code + ")"); });
    sel.value = etat.dep;
  }

  /* Affiche le nom de la ville choisie dans le champ de recherche. */
  function remplirCommunes() {
    if (!etat.ville) { recherche.afficher(""); return Promise.resolve(); }
    return fichierDep(depDeCommune(etat.ville)).then(function (f) {
      recherche.afficher((f.communes[etat.ville] || {}).n || etat.ville);
    }).catch(function () { recherche.afficher(etat.ville); });
  }

  var recherche = { afficher: function () {} };

  function remplirArrondissements() {
    var bloc = $("bloc-arr"), sel = $("f-arr");
    var plm = { "75056": 1, "69123": 1, "13055": 1 };
    if (!etat.ville || !plm[etat.ville]) { bloc.hidden = true; etat.arr = ""; return Promise.resolve(); }
    return fichierDep(depDeCommune(etat.ville)).then(function (f) {
      var ia = f.accidents.champs.indexOf("arr"), ic = f.accidents.champs.indexOf("com"), vus = {};
      f.accidents.lignes.forEach(function (l) { if (l[ic] === etat.ville && l[ia]) vus[l[ia]] = 1; });
      sel.innerHTML = "";
      option(sel, "", "Toute la commune");
      Object.keys(vus).sort().forEach(function (a) { option(sel, a, nomArrondissement(a)); });
      sel.value = etat.arr;
      bloc.hidden = Object.keys(vus).length === 0;
    });
  }

  function remplirAnnees() {
    [$("f-debut"), $("f-fin")].forEach(function (sel) {
      sel.innerHTML = "";
      etat.annees.forEach(function (a) { option(sel, a, a); });
    });
  }

  function lireAdresse() {
    var p = new URLSearchParams(location.search);
    var a = etat.annees, der = a[a.length - 1];
    etat.region = p.get("region") || "";
    etat.dep = p.get("dep") || "";
    etat.ville = p.get("ville") || "";
    etat.arr = p.get("arr") || "";
    if (etat.ville && !etat.dep) etat.dep = depDeCommune(etat.ville);
    var zi = etat.nat.zones_info;
    if (etat.dep && !zi["D" + etat.dep]) { etat.dep = ""; etat.ville = ""; }
    if (etat.dep && !etat.region && zi["D" + etat.dep].parent) etat.region = zi["D" + etat.dep].parent.slice(1);
    if (etat.region && !zi["R" + etat.region]) etat.region = "";
    // Période par défaut : les 5 dernières années disponibles
    var debut = parseInt(p.get("debut"), 10), fin = parseInt(p.get("fin"), 10);
    etat.fin = a.indexOf(fin) >= 0 ? fin : der;
    etat.debut = a.indexOf(debut) >= 0 ? debut : Math.max(a[0], etat.fin - 4);
    if (etat.debut > etat.fin) etat.debut = etat.fin;
  }

  function majAdresse() {
    var p = new URLSearchParams();
    if (etat.region) p.set("region", etat.region);
    if (etat.dep) p.set("dep", etat.dep);
    if (etat.ville) p.set("ville", etat.ville);
    if (etat.arr) p.set("arr", etat.arr);
    p.set("debut", etat.debut);
    p.set("fin", etat.fin);
    history.replaceState(null, "", "?" + p.toString());
    // Lien vers la carte en gardant la zone
    var h = new URLSearchParams();
    if (etat.ville) h.set("ville", etat.ville);
    // Carte : la ville, sinon le département
    if (!etat.ville && etat.dep) h.set("dep", etat.dep);
    $("lien-carte").href = "carte.html" + (h.toString() ? "?" + h.toString() : "");
  }

  function synchroniserControles() {
    $("f-region").value = etat.region;
    remplirDeps();
    $("f-debut").value = etat.debut;
    $("f-fin").value = etat.fin;
    etat.i0 = etat.annees.indexOf(etat.debut);
    etat.i1 = etat.annees.indexOf(etat.fin);
  }

  // ---------------------------------------------------------------- rendu général

  function rendre() {
    synchroniserControles();
    majAdresse();
    return remplirCommunes().then(remplirArrondissements).then(zoneCourante).then(function (zone) {
      etat.zone = zone;
      var periode = etat.debut === etat.fin ? "en " + etat.debut : "de " + etat.debut + " à " + etat.fin;
      $("titre").textContent = "Accidents de vélo : " + zone.nom;
      $("sous-titre").textContent = "Cyclistes impliqués dans un accident corporel " + periode +
        (zone.type === "FR" ? ", France métropolitaine." : ".");
      document.title = "Accidents de vélo : " + zone.nom + " – Carte Vélo France";
      if (!zone.z) {
        $("alertes").innerHTML = '<div class="alerte" role="alert"><strong>Aucune donnée</strong>Aucun accident n\'est recensé pour cette zone.</div>';
        return;
      }
      majAlertes(zone);
      majChiffres(zone);
      if (window.Chart) {
        majEvolution(zone);
        majVehicules(zone);
        majMotifs(zone);
        majSituations(zone);
        majPiste(zone);
        majVae(zone);
      }
      return majRatios(zone).then(function () { return majCorrelations(zone); });
    }).catch(function (e) {
      if (window.console) console.error(e);
      $("alertes").innerHTML = '<div class="alerte" role="alert"><strong>Données indisponibles</strong>' +
        "Les données n'ont pas pu être chargées. Elles sont recalculées chaque jour : réessayez plus tard.</div>";
    });
  }

  function majAlertes(zone) {
    var html = "";
    var total = somme(plage(zone.z.acc));
    if (total < 30) {
      html += '<div class="alerte faible"><strong>Effectifs faibles</strong>' + fmt0.format(total) +
        " accident" + (total > 1 ? "s" : "") + " sur la période : les chiffres sont affichés, mais ils varient beaucoup " +
        "d'une année à l'autre. Élargissez la période ou la zone avant d'en tirer une conclusion.</div>";
    }
    if (!window.Chart) {
      html += '<div class="alerte"><strong>Graphiques indisponibles</strong>La bibliothèque de graphiques n\'a pas pu être chargée. Les tableaux de données restent consultables.</div>';
    }
    $("alertes").innerHTML = html;
  }

  function majChiffres(zone) {
    var z = zone.z, n = nbAnnees();
    var acc = somme(plage(z.acc));
    // libellé au singulier ou au pluriel selon la valeur
    var lib = function (v, un, plusieurs) { return v >= 2 ? plusieurs : un; };
    var tues = somme(plage(z.tues)), hosp = somme(plage(z.hosp)), legers = somme(plage(z.legers));
    var items = [
      [acc, lib(acc, "accident", "accidents")],
      [tues, lib(tues, "cycliste tué", "cyclistes tués")],
      [hosp, lib(hosp, "blessé hospitalisé", "blessés hospitalisés")],
      [legers, lib(legers, "blessé léger", "blessés légers")]
    ];
    // Arrondi à l'unité (« 5 523 », pas « 5 523,0 ») ; une décimale seulement pour les petites valeurs (« 0,4 »)
    if (n > 1) items.push([acc / n, "accidents par an en moyenne", acc / n >= 10 ? fmt0 : fmt1]);
    $("chiffres").innerHTML = items.map(function (it) {
      return '<div class="chiffre"><span class="valeur">' + (it[2] || fmt0).format(it[0]) +
        '</span><span class="libelle">' + it[1] + "</span></div>";
    }).join("");
  }

  // ---------------------------------------------------------------- graphiques

  window.Chart && (function () {
    Chart.defaults.font.family = '"Atkinson Hyperlegible", system-ui, sans-serif';
    Chart.defaults.font.size = 13;
    Chart.defaults.color = C_TEXTE;
    Chart.defaults.animation = false;
    Chart.defaults.maintainAspectRatio = false;
    Chart.defaults.plugins.legend.labels.boxWidth = 12;
    Chart.defaults.plugins.legend.labels.boxHeight = 12;
    Chart.defaults.plugins.tooltip.callbacks.label = function (ctx) {
      var v = ctx.parsed.x != null && ctx.chart.options.indexAxis === "y" ? ctx.parsed.x : ctx.parsed.y;
      return (ctx.dataset.label ? ctx.dataset.label + " : " : "") + fmt0.format(v);
    };
  })();

  /* Les graphiques ne sont dessinés qu'à l'approche de l'écran : la page en compte une dizaine,
     et sur téléphone la plupart sont loin en bas. Le premier affichage est ainsi plus rapide. */
  var enAttente = {};
  var observateur = window.IntersectionObserver ? new IntersectionObserver(function (entrees) {
    entrees.forEach(function (e) {
      if (!e.isIntersecting) return;
      var id = e.target.id;
      observateur.unobserve(e.target);
      if (enAttente[id]) { var config = enAttente[id]; delete enAttente[id]; etat.graphes[id] = new Chart(e.target, config); }
    });
  }, { rootMargin: "400px 0px" }) : null;

  function graphe(id, config) {
    if (etat.graphes[id]) { etat.graphes[id].destroy(); delete etat.graphes[id]; }
    if (!observateur) { etat.graphes[id] = new Chart($(id), config); return; }
    enAttente[id] = config;
    observateur.unobserve($(id));          // le ré-observer déclenche un nouveau contrôle de visibilité
    observateur.observe($(id));
  }

  function axes(opts) {
    opts = opts || {};
    return {
      x: Object.assign({ grid: { display: false }, border: { color: C_GRILLE }, stacked: !!opts.stacked }, opts.x || {}),
      y: Object.assign({ beginAtZero: true, grid: { color: C_GRILLE }, border: { display: false }, stacked: !!opts.stacked,
                         ticks: { precision: 0 } }, opts.y || {})
    };
  }

  function tableHTML(entetes, lignes) {
    return "<table><thead><tr>" + entetes.map(function (e, i) {
      return '<th scope="col">' + echapper(e) + "</th>";
    }).join("") + "</tr></thead><tbody>" + lignes.map(function (l) {
      return "<tr>" + l.map(function (c, i) {
        return i === 0 ? '<th scope="row">' + echapper(c) + "</th>" : "<td>" + (typeof c === "number" ? fmt0.format(c) : echapper(c)) + "</td>";
      }).join("") + "</tr>";
    }).join("") + "</tbody></table>";
  }

  function majEvolution(zone) {
    var z = zone.z, a = etat.annees;
    // Une seule année choisie : on montre toute la série, l'année choisie mise en avant.
    var i0 = etat.i0, i1 = etat.i1, seule = i0 === i1;
    if (seule) { i0 = 0; i1 = a.length - 1; }
    var lab = a.slice(i0, i1 + 1);
    var tranche = function (t) { return t.slice(i0, i1 + 1); };
    var blesses = z.hosp.map(function (h, i) { return h + z.legers[i]; });
    var rayon = function (ctx) { return seule && lab[ctx.dataIndex] === etat.debut ? 6 : 3; };
    $("aide-evolution").textContent = seule
      ? "Toute la série est affichée ; l'année " + etat.debut + " est mise en avant."
      : "Années " + lab[0] + " à " + lab[lab.length - 1] + ".";
    var ligne = function (label, data, c) {
      return { label: label, data: data, borderColor: c, backgroundColor: c, borderWidth: 2,
               pointRadius: rayon, pointHoverRadius: 7, tension: 0 };
    };
    var opts = { plugins: { tooltip: { mode: "index", intersect: false } },
                 interaction: { mode: "index", intersect: false }, scales: axes() };
    graphe("g-evolution", { type: "line",
      data: { labels: lab, datasets: [ligne("Accidents", tranche(z.acc), C_SERIE1),
                                      ligne("Cyclistes blessés", tranche(blesses), C_SERIE2)] },
      options: opts });
    graphe("g-tues", { type: "line",
      data: { labels: lab, datasets: [ligne("Cyclistes tués", tranche(z.tues), C_SERIE1)] },
      options: Object.assign({}, opts, { plugins: Object.assign({}, opts.plugins, { legend: { display: false } }) }) });
    $("d-evolution").innerHTML = tableHTML(
      ["Année", "Accidents", "Tués", "Blessés hospitalisés", "Blessés légers", "Indemnes", "Gravité non renseignée"],
      lab.map(function (an, j) {
        var i = i0 + j; return [String(an), z.acc[i], z.tues[i], z.hosp[i], z.legers[i], z.indemnes[i], z.nr[i]];
      }));
  }

  /* Somme sur la période d'une matrice [année][catégorie][gravité] -> [catégorie][gravité] */
  function sommeMatrice(m) {
    var res = m[0].map(function (l) { return l.map(function () { return 0; }); });
    plage(m).forEach(function (an) { an.forEach(function (l, c) { l.forEach(function (v, g) { res[c][g] += v; }); }); });
    return res;
  }

  // Catégorie « non renseigné(e) » : retirée des graphiques de motifs et de situations
  function nonRenseigne(libelle) { return /^non renseign/i.test(libelle || ""); }

  function barresEmpilees(id, libelles, m, idTable, titreCol, sansNonRenseigne) {
    var lib = etat.nat.libelles;
    var ordre = libelles.map(function (_, i) { return i; })
      .filter(function (i) { return somme(m[i]) > 0 && !(sansNonRenseigne && nonRenseigne(libelles[i])); })
      .sort(function (a, b) { return somme(m[b]) - somme(m[a]); });
    var datasets = lib.gravite.map(function (g, gi) {
      return { label: g, data: ordre.map(function (i) { return m[i][gi]; }), backgroundColor: C_GRAV[gi],
               borderColor: "#ffffff", borderWidth: { right: 2 }, borderSkipped: false, barPercentage: 0.75 };
    }).filter(function (d) { return somme(d.data) > 0; });
    graphe(id, { type: "bar",
      data: { labels: ordre.map(function (i) { return libelles[i]; }), datasets: datasets },
      options: { indexAxis: "y", scales: axes({ stacked: true, x: { grid: { color: C_GRILLE }, border: { display: false }, ticks: { precision: 0 } },
                                                 y: { grid: { display: false }, beginAtZero: true } }),
                 plugins: { tooltip: { mode: "index", intersect: false,
                   callbacks: { footer: function (items) { return "Total : " + fmt0.format(somme(items.map(function (x) { return x.parsed.x; }))); } } } } } });
    $(idTable).innerHTML = tableHTML([titreCol].concat(lib.gravite, ["Total"]),
      ordre.map(function (i) { return [libelles[i]].concat(m[i], [somme(m[i])]); }));
  }

  function majVehicules(zone) {
    barresEmpilees("g-vehicules", etat.nat.libelles.vehicule, sommeMatrice(zone.z.veh), "d-vehicules", "Autre usager");
  }

  function majSituations(zone) {
    barresEmpilees("g-situ", etat.nat.libelles.situ, sommeMatrice(zone.z.situ), "d-situ", "Situation", true);
  }

  function majMotifs(zone) {
    var lib = etat.nat.libelles.trajet;
    var tot = lib.map(function (_, t) { return somme(plage(zone.z.traj).map(function (an) { return an[t]; })); });
    var ordre = tot.map(function (_, i) { return i; }).filter(function (i) { return tot[i] > 0 && !nonRenseigne(lib[i]); })
      .sort(function (a, b) { return tot[b] - tot[a]; });
    graphe("g-motifs", { type: "bar",
      data: { labels: ordre.map(function (i) { return lib[i]; }),
              datasets: [{ label: "Accidents", data: ordre.map(function (i) { return tot[i]; }), backgroundColor: C_SERIE1,
                           borderRadius: 4, borderSkipped: "start", barPercentage: 0.7 }] },
      options: { indexAxis: "y", plugins: { legend: { display: false } },
                 scales: axes({ x: { grid: { color: C_GRILLE }, border: { display: false }, ticks: { precision: 0 } },
                                y: { grid: { display: false } } }) } });
    $("d-motifs").innerHTML = tableHTML(["Motif", "Accidents"], ordre.map(function (i) { return [lib[i], tot[i]]; }));
  }

  function majPiste(zone) {
    var z = zone.z, a = etat.annees;
    var i0 = etat.i0, i1 = etat.i1;
    if (i1 - i0 < 2) { i0 = 0; i1 = a.length - 1; }   // moins de 3 ans : toute la série
    var lab = [], parts = [], lignes = [];
    for (var i = i0; i <= i1; i++) {
      var piste = somme(z.situ[i][1]), acc = z.acc[i];
      lab.push(a[i]);
      parts.push(acc ? Math.round(piste / acc * 1000) / 10 : null);
      lignes.push([String(a[i]), piste, acc, acc ? fmt1.format(piste / acc * 100) + " %" : "indisponible"]);
    }
    graphe("g-piste", { type: "line",
      data: { labels: lab, datasets: [{ label: "Part sur piste cyclable", data: parts, borderColor: C_SERIE1,
              backgroundColor: C_SERIE1, borderWidth: 2, pointRadius: 3, spanGaps: false }] },
      options: { plugins: { legend: { display: false },
                            tooltip: { callbacks: { label: function (c) { return fmt1.format(c.parsed.y) + " % des accidents"; } } } },
                 scales: axes({ y: { ticks: { callback: function (v) { return v + " %"; } } } }) } });
    $("d-piste").innerHTML = tableHTML(["Année", "Accidents sur piste cyclable", "Accidents", "Part"], lignes);
  }

  // ---------------------------------------------------------------- vélo électrique ou classique

  // Cyclistes accidentés selon le type de vélo, depuis que les VAE ont leur catégorie (2018).
  // On compte des cyclistes (et non des accidents) : un même accident peut impliquer les deux types.
  function majVae(zone) {
    var z = zone.z, a = etat.annees, depuis = etat.nat.vae_depuis;
    var bloc = $("bloc-vae");
    if (!depuis || !z.vae) { bloc.hidden = true; return; }
    bloc.hidden = false;
    var debut = Math.max(etat.debut, depuis), lab = [], vae = [], classique = [], lignes = [];
    var tot = { vae: 0, cl: 0, tuesVae: 0, tuesCl: 0, gravesVae: 0, gravesCl: 0 };
    for (var an = debut; an <= etat.fin; an++) {
      var i = a.indexOf(an);
      if (i < 0) continue;
      var cyclistes = z.tues[i] + z.hosp[i] + z.legers[i] + z.indemnes[i] + z.nr[i];
      var v = z.vae[i], cl = cyclistes - v[0];
      lab.push(an); vae.push(v[0]); classique.push(cl);
      tot.vae += v[0]; tot.cl += cl;
      tot.tuesVae += v[1]; tot.tuesCl += z.tues[i] - v[1];
      tot.gravesVae += v[1] + v[2]; tot.gravesCl += z.tues[i] + z.hosp[i] - v[1] - v[2];
      lignes.push([String(an), v[0], cl, cyclistes ? fmt1.format(v[0] / cyclistes * 100) + " %" : "indisponible"]);
    }
    if (!lab.length) {
      $("aide-vae").textContent = "Les vélos à assistance électrique ne sont distingués qu'à partir de " + depuis +
        " : choisissez une période qui se termine en " + depuis + " ou après.";
      $("resume-vae").textContent = "";
      if (etat.graphes["g-vae"]) { etat.graphes["g-vae"].destroy(); delete etat.graphes["g-vae"]; }
      $("d-vae").innerHTML = "";
      return;
    }
    var periode = lab[0] === lab[lab.length - 1] ? String(lab[0]) : lab[0] + "–" + lab[lab.length - 1];
    $("aide-vae").textContent = "Cyclistes impliqués dans un accident, selon leur vélo, " + periode +
      ". Les vélos à assistance électrique n'ont leur propre catégorie dans les fichiers que depuis " + depuis + ".";
    graphe("g-vae", { type: "bar",
      data: { labels: lab, datasets: [
        { label: "Vélo classique", data: classique, backgroundColor: C_SERIE1, borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.7 },
        { label: "Vélo à assistance électrique", data: vae, backgroundColor: C_SERIE2, borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.7 }] },
      options: { plugins: { tooltip: { mode: "index", intersect: false } }, interaction: { mode: "index", intersect: false },
                 scales: axes() } });
    // Résumé : part des VAE, et gravité comparée (tués, tués ou hospitalisés)
    var total = tot.vae + tot.cl, pc = function (x, n) { return n ? fmt1.format(x / n * 100) + " %" : "indisponible"; };
    $("resume-vae").textContent = total
      ? "Sur " + periode + ", " + pc(tot.vae, total) + " des cyclistes accidentés étaient sur un vélo électrique. " +
        "Part de tués : " + pc(tot.tuesVae, tot.vae) + " sur vélo électrique, " + pc(tot.tuesCl, tot.cl) + " sur vélo classique ; " +
        "tués ou hospitalisés : " + pc(tot.gravesVae, tot.vae) + " contre " + pc(tot.gravesCl, tot.cl) + "."
      : "Aucun cycliste accidenté sur la période.";
    $("d-vae").innerHTML = tableHTML(["Année", "Sur vélo électrique", "Sur vélo classique", "Part des vélos électriques"], lignes);
  }

  // ---------------------------------------------------------------- ratios (tableau classable)

  // ---- Cyclistes (Insee) ----
  // cyc = {"2017": n, "2023": n} pour une zone, {"2017": [n, actifs], ...} pour une commune.
  // Chaque année d'accidents est rapportée au recensement le plus proche (à égalité, le plus récent) ;
  // seules les années à partir du premier recensement où le vélo est distingué (2017) sont prises.
  function nbCyclistes(cyc, an) {
    var v = cyc ? cyc[String(an)] : null;
    if (Array.isArray(v)) v = v[0];
    return v == null ? null : v;
  }

  function recensementPour(an) {
    var r = etat.nat.cyclistes_annees || [], best = null;
    r.forEach(function (c) { if (best === null || Math.abs(an - c) <= Math.abs(an - best)) best = c; });
    return best;
  }

  // Années d'accidents retenues pour la colonne : la période choisie, à partir de 2017
  function periodeCyclistes() {
    var r = etat.nat.cyclistes_annees;
    if (!r || !r.length) return null;
    var debut = Math.max(etat.debut, r[0]);
    return debut > etat.fin ? null : { debut: debut, fin: etat.fin };
  }

  // Taux annuel moyen d'accidents pour 1 000 cyclistes, et nombre d'accidents utilisés
  function tauxCyclistes(accAn, cyc) {
    var p = periodeCyclistes();
    if (!p || !cyc) return { taux: null, acc: 0, raison: p ? "indisponible" : "hors période" };
    var total = 0, acc = 0, n = 0;
    for (var an = p.debut; an <= p.fin; an++) {
      var c = nbCyclistes(cyc, recensementPour(an));
      if (c == null) return { taux: null, acc: 0, raison: "indisponible" };
      if (c === 0) return { taux: null, acc: 0, raison: "aucun cycliste recensé" };
      var a = accAn(an);
      total += a / c; acc += a; n++;
    }
    return { taux: total / n * 1000, acc: acc, raison: null };
  }

  // accAn(an) : nombre d'accidents de l'année an pour cette ligne
  function ligneRatio(code, nom, accPeriode, pop, km, selection, cyc, accAn) {
    var n = nbAnnees(), parAn = accPeriode / n, tc = tauxCyclistes(accAn, cyc);
    var r = etat.nat.cyclistes_annees || [];
    return { code: code, nom: nom, acc: accPeriode, paran: parAn,
             parhab: pop ? parAn / pop * 1e5 : null, parkm: km ? parAn / km * 100 : null,
             parcyc: tc.taux, accCyc: tc.acc, raisonCyc: tc.raison,
             km: km, pop: pop, cyc: r.length ? nbCyclistes(cyc, r[r.length - 1]) : null, selection: !!selection };
  }

  // Texte d'avertissement sur la colonne « pour 1 000 cyclistes »
  function aideCyclistes() {
    var r = etat.nat.cyclistes_annees;
    if (!r || !r.length) return " Nombre de cyclistes indisponible lors de la dernière mise à jour.";
    var t = " Cyclistes : actifs qui vont travailler principalement à vélo, d'après les recensements Insee " + r.join(" et ") +
      ". C'est une donnée sur une courte période : le recensement ne distingue le vélo des deux-roues motorisés que depuis 2015." +
      " Seuls les accidents à partir de " + r[0] + " sont donc pris en compte dans cette colonne, chaque année étant rapportée au recensement le plus proche" +
      (r.length > 1 ? " (" + r[0] + " pour " + r[0] + "–" + (Math.ceil((r[0] + r[1]) / 2) - 1) + ", " + r[1] + " ensuite)" : "") +
      ". Les autres déplacements (études, loisirs, retraités) ne sont pas comptés.";
    var p = periodeCyclistes();
    if (!p) t += " La période choisie se termine avant " + r[0] + " : ce rapport ne peut pas être calculé.";
    else if (etat.debut < p.debut) t += " Pour la période choisie, la colonne porte donc sur " + p.debut + "–" + p.fin + ".";
    return t;
  }

  function majRatios(zone) {
    var nat = etat.nat, n = nbAnnees(), lignes = [], promesse = Promise.resolve();
    var accZone = function (code) { var z = nat.zones[code]; return z ? somme(plage(z.acc)) : 0; };
    var accZoneAn = function (code) {
      return function (an) { var z = nat.zones[code], i = etat.annees.indexOf(an); return z && i >= 0 ? z.acc[i] : 0; };
    };
    var aide = "Moyennes annuelles sur la période. La population et les km d'aménagements sont les valeurs actuelles. ";
    if (zone.type === "FR" || zone.type === "R") {
      zonesDe("D").filter(function (d) { return zone.type === "FR" || d.parent === zone.code; }).forEach(function (d) {
        var i = nat.zones_info["D" + d.code];
        lignes.push(ligneRatio(d.code, d.nom, accZone("D" + d.code), i.pop, i.km, false, i.cyc, accZoneAn("D" + d.code)));
      });
      aide += "Une ligne par département.";
    } else {
      var dep = zone.type === "D" ? zone.code.slice(1) : depDeCommune(zone.code);
      promesse = fichierDep(dep).then(function (f) {
        var champs = f.accidents.champs, ia = champs.indexOf("an"), ic = champs.indexOf("com"), par = {}, parAn = {};
        f.accidents.lignes.forEach(function (l) {
          var c = l[ic];
          if (!c) return;
          parAn[c] = parAn[c] || {};
          parAn[c][l[ia]] = (parAn[c][l[ia]] || 0) + 1;
          if (l[ia] >= etat.debut && l[ia] <= etat.fin) par[c] = (par[c] || 0) + 1;
        });
        var accComAn = function (c) { return function (an) { return (parAn[c] || {})[an] || 0; }; };
        Object.keys(par).forEach(function (c) {
          var info = f.communes[c] || {};
          lignes.push(ligneRatio(c, info.n || c, par[c], info.p, (info.km || {}).t, c === etat.ville, info.cyc, accComAn(c)));
        });
        if (zone.type === "ville" && !par[etat.ville]) {
          var info = f.communes[etat.ville] || {};
          lignes.push(ligneRatio(etat.ville, info.n || etat.ville, 0, info.p, (info.km || {}).t, true, info.cyc, accComAn(etat.ville)));
        }
      });
      aide += "Une ligne par commune ayant au moins un accident sur la période, avec le total du département pour comparaison.";
      promesse = promesse.then(function () {
        var i = nat.zones_info["D" + dep];
        lignes.push(ligneRatio("D" + dep, "Département : " + i.nom, accZone("D" + dep), i.pop, i.km, zone.type === "D", i.cyc, accZoneAn("D" + dep)));
      });
    }
    return promesse.then(function () {
      var fr = nat.zones_info.FR;
      lignes.push(ligneRatio("FR", "France métropolitaine", accZone("FR"), fr.pop, fr.km, zone.type === "FR", fr.cyc, accZoneAn("FR")));
      $("aide-ratios").textContent = aide + " Les valeurs suivies de « * » reposent sur moins de 10 accidents." + aideCyclistes();
      etat.lignesRatios = lignes;
      dessinerRatios();
    });
  }

  var COLONNES = [
    { cle: "nom", titre: "Zone" },
    { cle: "acc", titre: "Accidents sur la période" },
    { cle: "paran", titre: "Accidents par an", f: fmt1 },
    { cle: "parhab", titre: "Pour 100 000 hab. par an", f: fmt1 },
    { cle: "parkm", titre: "Pour 100 km d'aménagements par an", f: fmt2 },
    { cle: "parcyc", titre: function () {
        var p = periodeCyclistes();
        return "Pour 1 000 cyclistes (trajets domicile-travail) par an" + (p ? ", " + (p.debut === p.fin ? p.debut : p.debut + "–" + p.fin) : "");
      }, f: fmt1 },
    { cle: "km", titre: "Km d'aménagements" },
    { cle: "pop", titre: "Population" },
    { cle: "cyc", titre: function () {
        var r = etat.nat.cyclistes_annees || [];
        return "Actifs allant travailler à vélo" + (r.length ? " (" + r[r.length - 1] + ")" : "");
      } }
  ];

  function dessinerRatios() {
    var t = etat.tri, lignes = etat.lignesRatios.slice();
    var fixes = lignes.filter(function (l) { return l.code === "FR" || l.code[0] === "D" && l.nom.indexOf("Département : ") === 0; });
    var autres = lignes.filter(function (l) { return fixes.indexOf(l) < 0; });
    autres.sort(function (a, b) {
      var x = a[t.cle], y = b[t.cle];
      if (t.cle === "nom") return t.sens * String(x).localeCompare(String(y), "fr");
      if (x == null) return 1;
      if (y == null) return -1;
      return t.sens * (x - y);
    });
    var html = "<thead><tr>" + COLONNES.map(function (c) {
      var tri = t.cle === c.cle ? (t.sens < 0 ? "descending" : "ascending") : "none";
      var titre = typeof c.titre === "function" ? c.titre() : c.titre;
      return '<th scope="col" aria-sort="' + tri + '"><button type="button" data-cle="' + c.cle + '">' + echapper(titre) + "</button></th>";
    }).join("") + "</tr></thead><tbody>";
    autres.concat(fixes).forEach(function (l) {
      var peu = l.acc < 10;
      html += '<tr class="' + (l.selection ? "selection" : "") + '">' + COLONNES.map(function (c, i) {
        var v = l[c.cle];
        if (i === 0) return '<th scope="row">' + echapper(v) + "</th>";
        var txt = v == null ? (c.cle === "parcyc" && l.raisonCyc !== "indisponible" ? "non calculable" : "indisponible") : (c.f || fmt0).format(v);
        // Pour cette colonne, le seuil de 10 accidents porte sur les seules années retenues (2017 et après)
        var peuIci = c.cle === "parcyc" ? l.accCyc < 10 : peu;
        if (peuIci && (c.cle === "paran" || c.cle === "parhab" || c.cle === "parkm" || c.cle === "parcyc") && v != null) txt += "*";
        return '<td class="' + (peuIci ? "peu" : "") + '">' + txt + "</td>";
      }).join("") + "</tr>";
    });
    $("t-ratios-table").innerHTML = html + "</tbody>";
    $("t-ratios-table").querySelectorAll("thead button").forEach(function (b) {
      b.addEventListener("click", function () {
        var cle = b.getAttribute("data-cle");
        etat.tri = { cle: cle, sens: etat.tri.cle === cle ? -etat.tri.sens : (cle === "nom" ? 1 : -1) };
        dessinerRatios();
      });
    });
  }

  // ---------------------------------------------------------------- corrélations

  function pearson(x, y) {
    var n = x.length; if (n < 3) return null;
    var mx = somme(x) / n, my = somme(y) / n, sxy = 0, sxx = 0, syy = 0;
    for (var i = 0; i < n; i++) { var dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
  }

  function rangs(t) {
    var idx = t.map(function (v, i) { return i; }).sort(function (a, b) { return t[a] - t[b]; });
    var r = new Array(t.length), i = 0;
    while (i < idx.length) {
      var j = i;
      while (j + 1 < idx.length && t[idx[j + 1]] === t[idx[i]]) j++;
      for (var k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return r;
  }

  function spearman(x, y) { return pearson(rangs(x), rangs(y)); }

  function forceCorrelation(r) {
    var a = Math.abs(r);
    return a >= 0.7 ? "forte" : a >= 0.4 ? "modérée" : a >= 0.2 ? "faible" : "très faible ou nulle";
  }

  // Population minimale des communes de chaque onglet du nuage de points
  var SEUILS_COMMUNES = { com: 10000, com100: 100000 };

  function pointsCorrelation(zone) {
    var nat = etat.nat, n = nbAnnees(), pts = [];
    if (etat.niveau === "dep") {
      zonesDe("D").forEach(function (d) {
        var i = nat.zones_info["D" + d.code], z = nat.zones["D" + d.code];
        if (!i.pop || i.km == null) return;
        var sel = zone.type === "R" ? d.parent === zone.code : zone.type === "D" ? "D" + d.code === zone.code
          : zone.type === "ville" ? d.code === depDeCommune(zone.code) : false;
        // Pas de zone dans le fichier = aucun accident recensé
        var accAn = function (an) { var k = etat.annees.indexOf(an); return z && k >= 0 ? z.acc[k] : 0; };
        pts.push({ nom: d.nom, acc: z ? somme(plage(z.acc)) / n : 0, pop: i.pop, km: i.km, sel: sel,
                   tc: tauxCyclistes(accAn, i.cyc).taux });
      });
    } else {
      // Toujours toutes les communes de métropole au-dessus du seuil de l'onglet (10 000 ou 100 000 habitants) ;
      // celles de la zone choisie sont mises en avant (un département peut n'en compter qu'une).
      var g = nat.grandes_communes || {}, seuil = SEUILS_COMMUNES[etat.niveau];
      var deps = zone.type === "R" ? zonesDe("D").filter(function (d) { return d.parent === zone.code; }).map(function (d) { return d.code; }) : null;
      Object.keys(g).forEach(function (c) {
        var v = g[c];
        if (!v.p || v.km == null || v.p < seuil) return;
        var sel = zone.type === "ville" ? c === zone.code
          : zone.type === "D" ? v.d === zone.code.slice(1)
          : zone.type === "R" ? deps.indexOf(v.d) >= 0 : false;
        var accAn = function (an) { var k = etat.annees.indexOf(an); return k >= 0 ? v.acc[k] || 0 : 0; };
        pts.push({ nom: v.n, acc: somme(plage(v.acc)) / n, pop: v.p, km: v.km, sel: sel,
                   tc: tauxCyclistes(accAn, v.cy).taux });
      });
    }
    return pts;
  }

  // Valeurs extrêmes : points dont la distance de Cook dépasse ce seuil, c'est-à-dire ceux qui,
  // à eux seuls, déplacent fortement la droite de tendance (régression linéaire y = a + b·x).
  var SEUIL_COOK = 0.5;

  // Distance de Cook de chaque point pour la régression linéaire simple de y sur x.
  // Renvoie null si le calcul est impossible (moins de 3 points, x ou y constants).
  function distancesCook(x, y) {
    var n = x.length; if (n < 3) return null;
    var mx = somme(x) / n, my = somme(y) / n, sxx = 0, sxy = 0, i;
    for (i = 0; i < n; i++) { sxx += (x[i] - mx) * (x[i] - mx); sxy += (x[i] - mx) * (y[i] - my); }
    if (!sxx) return null;
    var b = sxy / sxx, a = my - b * mx, residus = [], s2 = 0;
    for (i = 0; i < n; i++) { residus.push(y[i] - a - b * x[i]); s2 += residus[i] * residus[i]; }
    s2 /= n - 2;                                   // variance résiduelle (2 paramètres estimés)
    if (!s2) return null;
    return x.map(function (v, k) {
      var h = 1 / n + (v - mx) * (v - mx) / sxx;   // effet de levier du point
      return residus[k] * residus[k] / (2 * s2) * h / ((1 - h) * (1 - h));
    });
  }

  // Liste de noms lisible : « Paris », « Paris et Toulouse », « Paris, Toulouse et Marseille »
  function listeNoms(noms) {
    return noms.length < 2 ? noms.join("") : noms.slice(0, -1).join(", ") + " et " + noms[noms.length - 1];
  }

  function texteCoef(x, y) {
    var rp = pearson(x, y), rs = spearman(x, y);
    return rp == null ? null : { rp: rp, rs: rs };
  }

  // Petit module Chart.js : écrit le nom des valeurs extrêmes à côté de leur point.
  var etiquettesExtremes = {
    id: "etiquettesExtremes",
    afterDatasetsDraw: function (chart) {
      var ctx = chart.ctx, zone = chart.chartArea;
      ctx.save();
      ctx.font = "700 12px 'Atkinson Hyperlegible', system-ui, sans-serif";
      ctx.textBaseline = "middle";
      chart.data.datasets.forEach(function (ds, d) {
        var meta = chart.getDatasetMeta(d);
        if (meta.hidden) return;
        ds.data.forEach(function (p, i) {
          if (!p.extreme) return;
          var el = meta.data[i], largeur = ctx.measureText(p.nom).width;
          // À droite du point, ou à gauche s'il est trop près du bord droit
          var aGauche = el.x + 10 + largeur > zone.right;
          ctx.textAlign = aGauche ? "right" : "left";
          var tx = aGauche ? el.x - 10 : el.x + 10, ty = Math.max(zone.top + 7, el.y);
          ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,0.9)";   // liseré blanc pour la lisibilité
          ctx.strokeText(p.nom, tx, ty);
          ctx.fillStyle = "#1f2a30";
          ctx.fillText(p.nom, tx, ty);
        });
      });
      ctx.restore();
    }
  };

  // num : 1, 2 ou 3 (numéro du nuage, sert aux identifiants g-cN, coef-N, excl-N)
  // Les points sans valeur (ex. nombre de cyclistes indisponible) sont écartés du nuage et signalés.
  function nuage(num, tousPts, fx, fy, titreX, titreY, motifManque) {
    var pts = tousPts.filter(function (p) { var a = fx(p), b = fy(p); return a != null && b != null && isFinite(a) && isFinite(b); });
    var manquants = tousPts.length - pts.length;
    var x = pts.map(fx), y = pts.map(fy);
    var cook = distancesCook(x, y) || [];
    var extreme = pts.map(function (p, i) { return cook[i] > SEUIL_COOK; });
    var nomsExt = pts.filter(function (p, i) { return extreme[i]; })
      .sort(function (a, b) { return cook[pts.indexOf(b)] - cook[pts.indexOf(a)]; })
      .map(function (p) { return p.nom; });

    // Case à cocher : désactivée quand aucun point n'est extrême
    var caseExcl = $("excl-" + num), libelle = $("excl-lib-" + num);
    caseExcl.disabled = !nomsExt.length;
    caseExcl.checked = !!nomsExt.length && etat.exclure[num];
    libelle.textContent = nomsExt.length ? "Exclure les valeurs extrêmes (" + listeNoms(nomsExt) + ")"
      : "Aucune valeur extrême détectée";
    var exclure = caseExcl.checked;

    // Les autres d'abord, la zone choisie ensuite : ses points sont dessinés par-dessus.
    var groupes = [
      { label: etat.niveau === "dep" ? "Autres départements" : "Autres communes", data: [], backgroundColor: "rgba(42, 120, 214, 0.55)", pointRadius: 4 },
      { label: "Zone sélectionnée", data: [], backgroundColor: C_SERIE2, pointRadius: 6 }
    ];
    pts.forEach(function (p, i) {
      if (exclure && extreme[i]) return;
      groupes[p.sel ? 1 : 0].data.push({ x: x[i], y: y[i], nom: p.nom, extreme: extreme[i] });
    });
    var ds = groupes.filter(function (gr) { return gr.data.length; }).map(function (gr) {
      return Object.assign(gr, {
        borderColor: function (c) { return c.raw && c.raw.extreme ? "#1f2a30" : "#ffffff"; },   // contour foncé = valeur extrême
        borderWidth: function (c) { return c.raw && c.raw.extreme ? 2 : 1; },
        pointHoverRadius: 8 });
    });
    graphe("g-c" + num, { type: "scatter", data: { datasets: ds }, plugins: [etiquettesExtremes],
      options: { plugins: { legend: { display: ds.length > 1 },
                            tooltip: { callbacks: { label: function (c) {
                              return c.raw.nom + " : " + fmt1.format(c.raw.x) + " ; " + fmt1.format(c.raw.y) +
                                (c.raw.extreme ? " (valeur extrême)" : ""); } } } },
                 scales: { x: { title: { display: true, text: titreX }, grid: { color: C_GRILLE }, border: { display: false }, beginAtZero: true },
                           y: { title: { display: true, text: titreY }, grid: { color: C_GRILLE }, border: { display: false }, beginAtZero: true } } } });

    // Coefficients avec et sans les valeurs extrêmes : les deux sont toujours affichés
    var garde = function (t) { return t.filter(function (v, i) { return !extreme[i]; }); };
    var tous = texteCoef(x, y), sans = nomsExt.length ? texteCoef(garde(x), garde(y)) : null;
    var nSans = pts.length - nomsExt.length;
    var principal = exclure ? sans : tous, nPrincipal = exclure ? nSans : pts.length;
    var txt;
    if (!principal) {
      txt = "Coefficients indisponibles (trop peu de points).";
    } else {
      txt = (exclure ? "Sans " + listeNoms(nomsExt) + " : " : "") +
        "Pearson r = " + fmt2.format(principal.rp) + ", Spearman ρ = " + fmt2.format(principal.rs) + " : corrélation " +
        forceCorrelation(principal.rs) + (principal.rs > 0 ? ", positive" : principal.rs < 0 ? ", négative" : "") +
        " (" + nPrincipal + " points).";
      var autre = exclure ? tous : sans;
      if (autre) {
        txt += (exclure ? " Avec toutes les valeurs : " : " Sans " + listeNoms(nomsExt) + " : ") +
          "r = " + fmt2.format(autre.rp) + ", ρ = " + fmt2.format(autre.rs) + ".";
      }
    }
    if (manquants) txt += " " + manquants + (manquants > 1 ? " zones écartées" : " zone écartée") + " : " + (motifManque || "donnée indisponible") + ".";
    $("coef-" + num).textContent = txt;
    return tousPts.map(function (p) { var i = pts.indexOf(p); return i >= 0 && extreme[i]; });
  }

  function majCorrelations(zone) {
    $("niv-dep").setAttribute("aria-selected", etat.niveau === "dep");
    $("niv-com").setAttribute("aria-selected", etat.niveau === "com");
    $("niv-com100").setAttribute("aria-selected", etat.niveau === "com100");
    var pts = pointsCorrelation(zone);
    var n = nbAnnees();
    var aide = (etat.niveau === "dep" ? "Les " + pts.length + " départements métropolitains" +
      (zone.type === "FR" ? "" : ", ceux de la zone choisie en orange") + ". " :
      "Les " + pts.length + " communes de plus de " + fmt0.format(SEUILS_COMMUNES[etat.niveau]) + " habitants de métropole" +
      (zone.type === "FR" ? "" : ", celles de la zone choisie en orange") + ". ") +
      "Accidents : moyenne par an sur " + (n > 1 ? n + " ans (" + etat.debut + "–" + etat.fin + ")" : etat.debut) +
      ". Population et km d'aménagements : valeurs actuelles.";
    if (pts.length < 10) {
      aide += " Trop peu de points (" + pts.length + ") pour calculer une corrélation fiable : choisissez une zone plus large.";
    }
    $("aide-correl").textContent = aide + " Les valeurs extrêmes (contour foncé et nom affiché) sont les points qui, à eux seuls, " +
      "déplacent fortement la droite de tendance ; chaque graphique permet de les exclure.";
    var ext = [[], [], []];
    if (window.Chart) {
      ext[0] = nuage(1, pts, function (p) { return p.km; }, function (p) { return p.acc; },
        "Km d'aménagements cyclables", "Accidents par an");
      ext[1] = nuage(2, pts, function (p) { return p.pop; }, function (p) { return p.acc; },
        "Habitants", "Accidents par an");
      var pc = periodeCyclistes();
      ext[2] = nuage(3, pts, function (p) { return p.km; }, function (p) { return p.tc; },
        "Km d'aménagements cyclables",
        "Accidents pour 1 000 cyclistes par an",                      // la période est dans le titre
        pc ? "nombre de cyclistes indisponible ou nul" : "la période choisie se termine avant " + ((etat.nat.cyclistes_annees || [2017])[0]));
      $("cap-c3").textContent = "Accidents pour 1 000 cyclistes par an et km d'aménagements" +
        (pc ? " (" + (pc.debut === pc.fin ? pc.debut : pc.debut + "–" + pc.fin) + ")" : "");
    }
    $("d-correl").innerHTML = tableHTML(
      ["Zone", "Accidents par an", "Population", "Km d'aménagements", "Km pour 10 000 hab.", "Accidents pour 100 000 hab. par an",
       "Accidents pour 1 000 cyclistes par an (depuis 2017)", "Valeur extrême sur le graphique"],
      pts.map(function (p, i) {
        var sur = [1, 2, 3].filter(function (k) { return ext[k - 1][i]; }).join(", ");
        return [p.nom, fmt1.format(p.acc), p.pop, p.km, fmt1.format(p.km / p.pop * 1e4), fmt1.format(p.acc / p.pop * 1e5),
                p.tc == null ? "indisponible" : fmt1.format(p.tc), sur || "–"];
      }));
  }

  // ---------------------------------------------------------------- démarrage

  charger("data/accidents/national.json").then(function (nat) {
    etat.nat = nat;
    etat.annees = nat.annees;
    zonesDe("R").forEach(function (r) { option($("f-region"), r.code, r.nom); });
    remplirAnnees();
    lireAdresse();
    if (nat.source_texte) $("source-acc").textContent = nat.source_texte;

    $("f-region").addEventListener("change", function (e) {
      etat.region = e.target.value; etat.dep = ""; etat.ville = ""; etat.arr = ""; rendre();
    });
    $("f-dep").addEventListener("change", function (e) {
      etat.dep = e.target.value; etat.ville = ""; etat.arr = "";
      if (etat.dep) etat.region = (etat.nat.zones_info["D" + etat.dep].parent || "").slice(1);
      rendre();
    });
    recherche = RechercheVille.attacher($("f-ville"), $("f-ville-suggestions"), function (v) {
      etat.ville = v.entiere || v.code;
      etat.arr = v.entiere ? v.code : "";
      etat.dep = depDeCommune(etat.ville);
      var zi = etat.nat.zones_info["D" + etat.dep];
      if (!zi) { etat.ville = ""; etat.arr = ""; etat.dep = ""; }
      else etat.region = (zi.parent || "").slice(1);
      rendre();
    });
    $("f-ville").addEventListener("search", function () {     // bouton « effacer » du champ
      if (!$("f-ville").value && etat.ville) { etat.ville = ""; etat.arr = ""; rendre(); }
    });
    $("f-arr").addEventListener("change", function (e) { etat.arr = e.target.value; rendre(); });
    $("f-debut").addEventListener("change", function (e) {
      etat.debut = parseInt(e.target.value, 10); if (etat.debut > etat.fin) etat.fin = etat.debut; rendre();
    });
    $("f-fin").addEventListener("change", function (e) {
      etat.fin = parseInt(e.target.value, 10); if (etat.fin < etat.debut) etat.debut = etat.fin; rendre();
    });
    $("niv-dep").addEventListener("click", function () { etat.niveau = "dep"; majCorrelations(etat.zone); });
    $("niv-com").addEventListener("click", function () { etat.niveau = "com"; majCorrelations(etat.zone); });
    $("niv-com100").addEventListener("click", function () { etat.niveau = "com100"; majCorrelations(etat.zone); });
    [1, 2, 3].forEach(function (k) {
      $("excl-" + k).addEventListener("change", function (e) { etat.exclure[k] = e.target.checked; majCorrelations(etat.zone); });
    });
    return rendre();
  }).catch(function (e) {
    if (window.console) console.error(e);
    $("sous-titre").textContent = "";
    $("alertes").innerHTML = '<div class="alerte" role="alert"><strong>Données indisponibles</strong>' +
      "Les statistiques d'accidents n'ont pas pu être chargées. Elles sont recalculées chaque jour : réessayez plus tard.</div>";
  });
})();
