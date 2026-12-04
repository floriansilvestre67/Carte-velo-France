/* Carte Vélo France — code commun de la carte (carte.html) : formats, fond de carte, calques.
   Expose window.CVF :
     - formats (echapper, ordinal, dateFr, nombre) et palette de couleurs ;
     - fichier(chemin) : lecture des fichiers de données, mise en cache ;
     - creerCarte(id) : carte Leaflet avec le fond OpenStreetMap en gris ;
     - creerCalques(carte, options) : les quatre calques (vélos en libre-service, pistes CyclOSM,
       stationnement, lieux à visiter) et leurs bascules flottantes, toujours visibles.
   Nécessite Leaflet et Leaflet.markercluster. */
(function () {
  "use strict";

  // ---------------------------------------------------------------- formats et couleurs

  // Palette séquentielle (5 classes) : du vert très clair au vert foncé.
  var COULEURS = ["#e3f2ea", "#a8d8bf", "#5fb592", "#21885f", "#0b5a40"];
  var COULEUR_INDISPO = "#c9cfcc";

  function echapper(texte) {
    var div = document.createElement("div");
    div.textContent = texte == null ? "" : String(texte);
    return div.innerHTML;
  }

  function ordinal(n) { return n === 1 ? "1er" : n + "e"; }

  function nombre(v, decimales) {
    var d = decimales || 0;
    return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
  }

  function dateFr(iso, avecHeure) {
    if (!iso) return null;
    var d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso);
    if (isNaN(d)) return iso;
    var opts = { day: "numeric", month: "long", year: "numeric" };
    if (avecHeure) { opts.hour = "2-digit"; opts.minute = "2-digit"; }
    return d.toLocaleString("fr-FR", opts).replace(/^1 /, "1er ");
  }

  /* Seuils par quantiles : chaque couleur regroupe à peu près le même nombre de territoires. */
  function seuilsQuantiles(valeurs) {
    var v = valeurs.filter(function (x) { return x !== null && x !== undefined; }).sort(function (a, b) { return a - b; });
    if (!v.length) return [];
    var s = [v[0]];
    for (var i = 1; i < COULEURS.length; i++) s.push(v[Math.floor(i * v.length / COULEURS.length)]);
    s.push(v[v.length - 1]);
    return s;
  }

  function classe(valeur, seuils) {
    if (valeur === null || valeur === undefined || !seuils.length) return -1;
    for (var i = COULEURS.length - 1; i >= 1; i--) {
      if (valeur >= seuils[i] && seuils[i] > seuils[0]) return i;
    }
    return 0;
  }

  function couleur(valeur, seuils) {
    var c = classe(valeur, seuils);
    return c < 0 ? COULEUR_INDISPO : COULEURS[c];
  }

  // ---------------------------------------------------------------- données

  var cache = {};
  function fichier(chemin) {
    if (!cache[chemin]) {
      cache[chemin] = fetch("data/" + chemin).then(function (r) { if (!r.ok) throw new Error(chemin); return r.json(); });
      cache[chemin].catch(function () { delete cache[chemin]; });
    }
    return cache[chemin];
  }

  // ---------------------------------------------------------------- carte

  function creerCarte(id) {
    var carte = L.map(id, { zoomSnap: 0.25, minZoom: 4, maxZoom: 18, attributionControl: true });
    carte.setView([46.6, 2.4], 5.75);
    // Fond OpenStreetMap, passé en gris (classe CSS « fond-gris ») pour laisser la couleur aux données.
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, className: "fond-gris",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a> | <a href="mentions-legales.html">Mentions légales</a>'
    }).addTo(carte);
    return carte;
  }

  // ---------------------------------------------------------------- calques

  var ZOOM_DETAIL = 11;   // stationnement et lieux : chargés seulement en zoomant sur une ville

  // Lieux à visiter : couleurs catégorielles validées (outil dataviz) ; le pictogramme porte aussi la catégorie.
  var POI_COULEURS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300"];
  var POI_PICTOS = [
    '<path d="M3 13h10M4 6h8M5 6v6M8 6v6M11 6v6M3 6l5-3 5 3" />',                 // musée : colonnes
    '<path d="M3 13V6l2-1v2l2-1v2l2-1V6l2-1v8M3 13h10" />',                        // monument : créneaux
    '<path d="M8 2v3M6.5 3.5h3M4 13V8l4-3 4 3v5M7 13v-3h2v3" />',                    // patrimoine : chapelle
    '<path d="M8 13v-3M8 10c-3 0-4-2-4-4 0-2 2-4 4-4s4 2 4 4c0 2-1 4-4 4z" />',     // parc : arbre
    '<path d="M2 13l4-7 3 4 2-3 3 6z" />',                                         // nature : montagne
    '<circle cx="4.5" cy="10.5" r="2.5"/><circle cx="11.5" cy="10.5" r="2.5"/><path d="M4.5 10.5L7 6h3l1.5 4.5M7 6l1 4.5" />'  // vélo
  ];
  var POI_NOMS_COURTS = ["Musée", "Monument historique", "Patrimoine", "Parc ou jardin", "Nature", "Itinéraire vélo"];

  // Bascules : ordre, libellé court, infobulle, pictogramme
  var BASCULES = [
    { nom: "vls", libelle: "Libre-service", aide: "Stations de vélos en libre-service",
      picto: '<circle cx="5" cy="15" r="3.2"/><circle cx="15" cy="15" r="3.2"/><path d="M5 15l3-6h5l2 6M8 9l2 6M12 6h2"/>' },
    { nom: "cyclosm", libelle: "Pistes", aide: "Pistes et bandes cyclables (CyclOSM)",
      picto: '<path d="M6 18L9 2M14 18L11 2M10 4v2M10 9v2M10 14v2"/>' },
    { nom: "stationnement", libelle: "Stationnement", aide: "Stationnement vélo (OpenStreetMap)",
      picto: '<rect x="3" y="3" width="14" height="14" rx="3"/><path d="M8 14V6h3a2.5 2.5 0 0 1 0 5H8"/>' },
    { nom: "poi", libelle: "À visiter", aide: "Lieux à visiter à vélo",
      picto: '<path d="M10 18s-5.5-5.2-5.5-9A5.5 5.5 0 0 1 15.5 9c0 3.8-5.5 9-5.5 9z"/><circle cx="10" cy="9" r="2"/>' }
  ];

  /* options :
       departementsVisibles() -> codes des départements à charger (stationnement, lieux)
       villeActive()          -> vrai si une ville est choisie (les lieux se chargent alors sans zoomer)
       legendes               -> élément où afficher la légende des calques actifs (facultatif)
       surChangement()        -> appelé quand un calque est activé ou désactivé (facultatif) */
  function creerCalques(carte, options) {
    options = options || {};
    var actifs = {}, boutons = {}, couches = {}, statCharges = {}, poiCharges = {};
    var statut = null;

    carte.createPane("calqueCyclOSM");
    carte.getPane("calqueCyclOSM").style.zIndex = 450;
    // Points cliquables (stations de vélos en libre-service, stationnement) : au-dessus des communes
    // cliquables (405), sinon le clic sur une station sélectionnerait la commune en dessous
    carte.createPane("calquePoints");
    carte.getPane("calquePoints").style.zIndex = 420;
    // Pistes CyclOSM : le serveur (bénévole) freine quand on lui demande trop d'images d'un coup.
    // On ne charge donc les images qu'une fois le déplacement terminé (pas pendant l'animation de zoom),
    // on garde peu d'images hors écran, et on réessaie une fois une image qui n'arrive pas.
    var cyclosmLent = false;
    couches.cyclosm = L.tileLayer("https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm-lite/{z}/{x}/{y}.png", {
      subdomains: "abc", maxZoom: 18, pane: "calqueCyclOSM",
      updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 1,
      attribution: 'Pistes : <a href="https://www.cyclosm.org">CyclOSM</a>'
    });
    function tuileRatee(img, coords) {
      if (!img._reessai) {                        // un seul nouvel essai
        img._reessai = true;
        img.src = couches.cyclosm.getTileUrl(coords) + "?essai=2";
        setTimeout(function () {                  // toujours rien après le nouvel essai : on prévient
          if (img.isConnected && !(img.complete && img.naturalWidth) && !cyclosmLent) { cyclosmLent = true; majLegendes(); }
        }, 10000);
        return;
      }
      if (!cyclosmLent) { cyclosmLent = true; majLegendes(); }
    }
    couches.cyclosm.on("tileloadstart", function (e) {
      // Une image qui n'arrive pas en 10 s (serveur bloqué) est redemandée une fois
      setTimeout(function () {
        if (e.tile.isConnected && !(e.tile.complete && e.tile.naturalWidth) && !e.tile._reessai) tuileRatee(e.tile, e.coords);
      }, 10000);
    });
    couches.cyclosm.on("tileerror", function (e) {
      setTimeout(function () { tuileRatee(e.tile, e.coords); }, e.tile._reessai ? 0 : 4000);
    });
    couches.cyclosm.on("tileload", function () {
      if (cyclosmLent) { cyclosmLent = false; majLegendes(); }
    });

    function groupe(classeCss, rayon, sansRegroupementA, attribution) {
      return L.markerClusterGroup({
        // Ajout des points par petits paquets (50 ms), pour que la page reste réactive pendant le chargement
        chunkedLoading: true, chunkInterval: 50, chunkDelay: 16, showCoverageOnHover: false, maxClusterRadius: rayon,
        disableClusteringAtZoom: sansRegroupementA, attribution: attribution,
        iconCreateFunction: function (c) {
          var n = c.getChildCount(), taille = n < 100 ? 32 : n < 1000 ? 40 : 48;
          return L.divIcon({ html: "<span>" + n + "</span>", className: classeCss, iconSize: [taille, taille] });
        }
      });
    }

    // --- état des bascules (infobulle + texte lu par les lecteurs d'écran)
    function indiquer(nom, message) {
      var b = boutons[nom];
      if (!b) return;
      var def = BASCULES.filter(function (x) { return x.nom === nom; })[0];
      b.title = def.aide + (message ? " — " + message : "");
      b.classList.toggle("en-attente", !!message && actifs[nom]);
      if (statut && message && actifs[nom]) statut.textContent = def.aide + " : " + message;
    }

    // --- vélos en libre-service
    function activerVLS(actif) {
      if (!actif) { if (couches.vls) carte.removeLayer(couches.vls); indiquer("vls", ""); return; }
      if (couches.vls) { carte.addLayer(couches.vls); return; }
      indiquer("vls", "chargement…");
      fetch("data/stations.json").then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (donnees) {
        // Le regroupement est placé sur la carte AVANT d'y ajouter les ~40 000 stations : sinon la bibliothèque
        // les traite d'un seul bloc (la page se figeait plus de 2 secondes) au lieu de les répartir par paquets.
        var g = groupe("cluster-vls", 50);
        couches.vls = g;
        if (actifs.vls) carte.addLayer(g);
        g.addLayers(donnees.stations.map(function (s) {
          var m = L.circleMarker([s[0], s[1]], { pane: "calquePoints", radius: 6, color: "#ffffff", weight: 1.5, fillColor: "#0e7c5a", fillOpacity: 1 });
          var velos = s[3] == null ? "disponibilité inconnue" : s[3] + (s[3] > 1 ? " vélos disponibles" : " vélo disponible");
          if (s[5] === 1) m.setStyle({ fillColor: "#ffffff", color: "#0e7c5a", weight: 2 });
          m.bindPopup("<strong>" + echapper(s[2] || "Station") + "</strong><br>" +
            (s[5] === 1 ? "Zone de stationnement d'un service en free-floating<br>" : "") + echapper(velos) +
            "<br><small>" + echapper(donnees.systemes[s[4]] || "") + "</small>" +
            '<div class="actions-station"></div>');                 // boutons d'itinéraire (js/itineraire.js)
          return m;
        }));
        indiquer("vls", "");
      }).catch(function () {
        indiquer("vls", "indisponible pour le moment");
        basculer("vls", false);
      });
    }

    // --- stationnement (emplacements OpenStreetMap)
    function nomValeur(f, champ, i) { return i >= 0 ? f.valeurs[champ][i] : null; }

    function popupStationnement(f, p) {
      var k = {}; f.champs.forEach(function (c, i) { k[c] = p[i]; });
      var accroche = nomValeur(f, "accroche", k.accroche), protection = nomValeur(f, "protection", k.protection);
      var oui = function (v) { return v === 1 ? "oui" : v === 0 ? "non" : "non renseigné"; };
      var secu = accroche === "cadre" || accroche === "cadre et roue";
      var lignes = [
        "Capacité : " + (k.capacite != null ? k.capacite + " place" + (k.capacite > 1 ? "s" : "") : "non renseignée") +
          (k.capacite_cargo ? " (dont " + k.capacite_cargo + " vélo-cargo)" : ""),
        "Accroche : " + (accroche || "non renseignée"),
        nomValeur(f, "mobilier", k.mobilier) ? "Mobilier : " + nomValeur(f, "mobilier", k.mobilier) : null,
        protection && protection.indexOf("ferm") >= 0 ? "Fermé : " + protection : null,
        "Couvert : " + oui(k.couverture) + ", surveillé : " + oui(k.surveillance) + ", gratuit : " + oui(k.gratuit),
        nomValeur(f, "acces", k.acces) ? "Accès : " + nomValeur(f, "acces", k.acces) : null
      ];
      return "<strong>" + (secu ? "Stationnement sécurisé" : "Stationnement vélo") + "</strong><br>" +
        lignes.filter(Boolean).map(echapper).join("<br>") +
        "<br><small>© les contributeurs d'OpenStreetMap sous licence ODbL</small>";
    }

    function calqueStationnement() {
      if (!couches.stationnement) {
        couches.stationnement = groupe("cluster-stat", 45, 17, "Stationnement : © les contributeurs d'OpenStreetMap sous licence ODbL");
      }
      return couches.stationnement;
    }

    function majStationnement() {
      if (!actifs.stationnement) return;
      if (carte.getZoom() < ZOOM_DETAIL) { indiquer("stationnement", "zoomez sur une ville pour les voir"); return; }
      var aCharger = (options.departementsVisibles ? options.departementsVisibles() : [])
        .filter(function (d) { return !statCharges[d]; }).slice(0, 4);
      if (!aCharger.length) { indiquer("stationnement", ""); return; }
      indiquer("stationnement", "chargement…");
      Promise.all(aCharger.map(function (dep) {
        statCharges[dep] = true;
        return fichier("stationnement/" + dep + ".json").then(function (f) {
          var ia = f.champs.indexOf("accroche");
          calqueStationnement().addLayers(f.points.map(function (p) {
            var acc = nomValeur(f, "accroche", p[ia]);
            var secu = acc === "cadre" || acc === "cadre et roue";
            var m = L.circleMarker([p[0], p[1]], secu
              ? { pane: "calquePoints", radius: 6, color: "#ffffff", weight: 1.5, fillColor: "#1f2a2e", fillOpacity: 1 }
              : { pane: "calquePoints", radius: 5, color: "#1f2a2e", weight: 1.5, fillColor: "#ffffff", fillOpacity: 1 });
            m.bindPopup(function () { return popupStationnement(f, p); });
            return m;
          }));
        }).catch(function () { delete statCharges[dep]; });
      })).then(function () { indiquer("stationnement", ""); });
    }

    // --- lieux à visiter
    function iconePoi(cat) {
      return L.divIcon({ className: "icone-poi", iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12],
        html: '<span style="background:' + POI_COULEURS[cat] + '"><svg viewBox="0 0 16 16" aria-hidden="true">' +
              POI_PICTOS[cat] + "</svg></span>" });
    }

    function popupPoi(f, p) {
      var k = {}; f.champs.forEach(function (c, i) { k[c] = p[i]; });
      // « En savoir plus » : l'article Wikipédia du lieu quand Wikidata le connaît ; sinon, pour les fiches
      // DATAtourisme (peu parlantes), une recherche Wikipédia sur son nom ; sinon la fiche officielle.
      var url = k.wikipedia || (f.sources[k.source] === "DATAtourisme" || !/^https?:\/\//.test(k.lien || "")
        ? "https://fr.wikipedia.org/w/index.php?search=" + encodeURIComponent(k.nom) : k.lien);
      var texte = k.wikipedia ? "En savoir plus sur Wikipédia" : /wikipedia\.org\/w\/index/.test(url) ? "Chercher sur Wikipédia" : "En savoir plus";
      var lien = '<br><a href="' + echapper(url) + '" target="_blank" rel="noopener">' + texte + "</a>";
      return "<strong>" + echapper(k.nom) + "</strong><br>" + echapper(f.categories[k.categorie]) +
        (k.statut ? ", " + echapper(k.statut) : "") +
        (k.description ? '<br><span class="desc-poi">' + echapper(k.description) + "</span>" : "") + lien +
        "<br><small>Source : " + echapper(f.sources[k.source]) + "</small>" +
        // boutons d'itinéraire (js/itineraire.js) : catégorie et statut pour en faire une étape
        '<div class="actions-lieu" data-categorie="' + echapper(f.categories[k.categorie]) + '" data-statut="' +
        echapper(k.statut || "") + '"></div>';
    }

    function calquePoi() {
      if (!couches.poi) {
        couches.poi = groupe("cluster-poi", 50, 16,
          "Lieux : DATAtourisme, Ministère de la Culture (Mérimée, Muséofile, jardins remarquables), Wikidata");
      }
      return couches.poi;
    }

    function chargerPoi(dep) {
      if (poiCharges[dep]) return poiCharges[dep];
      poiCharges[dep] = fichier("poi/" + dep + ".json").then(function (f) {
        // filtre de sécurité : un ancien fichier repris pourrait encore contenir des services vélo
        f.points = f.points.filter(function (p) { return p[3] < POI_COULEURS.length; });
        calquePoi().addLayers(f.points.map(function (p) {
          var m = L.marker([p[0], p[1]], { icon: iconePoi(p[3]), title: p[2], keyboard: true });
          m.bindPopup(function () { return popupPoi(f, p); });
          m._cle = p[0] + "," + p[1] + "," + p[2];
          return m;
        }));
        return f;
      });
      poiCharges[dep].catch(function () { delete poiCharges[dep]; });
      return poiCharges[dep];
    }

    function majPoi() {
      if (!actifs.poi) return;
      var ville = options.villeActive && options.villeActive();
      if (carte.getZoom() < ZOOM_DETAIL && !ville) { indiquer("poi", "zoomez sur une ville pour les voir"); return; }
      var deps = (options.departementsVisibles ? options.departementsVisibles() : []).slice(0, 4);
      indiquer("poi", "chargement…");
      Promise.all(deps.map(function (d) { return chargerPoi(d).catch(function () { return null; }); }))
        .then(function () { indiquer("poi", ""); });
    }

    /* Ouvre le lieu (repéré par sa ligne brute dans poi/{dep}.json) en activant le calque si besoin */
    function montrerLieu(dep, brut) {
      basculer("poi", true);
      chargerPoi(dep).then(function () {
        var cle = brut[0] + "," + brut[1] + "," + brut[2], cible = null;
        calquePoi().eachLayer(function (m) { if (m._cle === cle) cible = m; });
        if (cible) calquePoi().zoomToShowLayer(cible, function () { cible.openPopup(); });
      });
    }

    // --- légendes (si un conteneur est fourni)
    function majLegendes() {
      var el = options.legendes;
      if (!el) return;
      var html = "";
      if (actifs.cyclosm) {
        // Codes de tracé de CyclOSM : trait plein, tirets, tirets espacés
        var trait = function (tirets) {
          return '<svg viewBox="0 0 28 8" width="28" height="8" aria-hidden="true"><line x1="1" y1="4" x2="27" y2="4" ' +
            'stroke="#1d4fd8" stroke-width="3"' + (tirets ? ' stroke-dasharray="' + tirets + '"' : "") + "/></svg>";
        };
        html += '<p class="legende-calque legende-pistes" title="Piste : séparée des voitures ; bande : peinte sur la chaussée ; voie partagée : couloir de bus ouvert aux vélos">' +
          "<span>" + trait("") + "Piste cyclable</span>" +
          "<span>" + trait("5 3") + "Bande cyclable</span>" +
          "<span>" + trait("3 6") + "Voie partagée</span></p>";
        if (cyclosmLent) {
          html += '<p class="legende-calque note-pistes" role="status">Le serveur CyclOSM répond mal en ce moment : ' +
            "certaines pistes peuvent ne pas s'afficher. Réessayez dans quelques minutes.</p>";
        }
      }
      if (actifs.stationnement) {
        html += '<p class="legende-calque legende-stat"><i class="pt-secu" aria-hidden="true"></i>Stationnement sécurisé (accroche cadre)' +
          '<i class="pt-simple" aria-hidden="true"></i>autre</p>';
      }
      if (actifs.poi) {
        html += '<p class="legende-calque legende-poi">' + POI_NOMS_COURTS.map(function (n, i) {
          return '<span><i style="background:' + POI_COULEURS[i] + '" aria-hidden="true"></i>' + n + "</span>";
        }).join("") + "</p>";
      }
      el.innerHTML = html;
      el.hidden = !html;
    }

    // --- bascules
    function basculer(nom, actif) {
      actifs[nom] = !!actif;
      if (boutons[nom]) boutons[nom].setAttribute("aria-pressed", actif ? "true" : "false");
      if (nom === "vls") activerVLS(actif);
      else if (nom === "cyclosm") { if (actif) couches.cyclosm.addTo(carte); else carte.removeLayer(couches.cyclosm); }
      else if (nom === "stationnement") {
        if (actif) { carte.addLayer(calqueStationnement()); majStationnement(); }
        else if (couches.stationnement) carte.removeLayer(couches.stationnement);
      } else if (nom === "poi") {
        if (actif) { carte.addLayer(calquePoi()); majPoi(); }
        else if (couches.poi) carte.removeLayer(couches.poi);
      }
      if (!actif) indiquer(nom, "");
      majLegendes();
      if (options.surChangement) options.surChangement();
    }

    var Controle = L.Control.extend({
      options: { position: "topright" },
      onAdd: function () {
        var div = L.DomUtil.create("div", "bascules");
        div.setAttribute("role", "group");
        div.setAttribute("aria-label", "Calques de la carte");
        BASCULES.forEach(function (b) {
          var bouton = L.DomUtil.create("button", "bascule", div);
          bouton.type = "button";
          bouton.setAttribute("aria-pressed", "false");
          bouton.title = b.aide;
          bouton.setAttribute("aria-label", b.aide);
          bouton.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true">' + b.picto + "</svg><span>" + b.libelle + "</span>";
          bouton.addEventListener("click", function () {
            basculer(b.nom, !actifs[b.nom]);
            // Le nom du calque s'affiche un instant (utile sur téléphone, où il n'y a pas de survol)
            bouton.classList.add("montre-nom");
            clearTimeout(bouton._minuterie);
            bouton._minuterie = setTimeout(function () { bouton.classList.remove("montre-nom"); }, 1500);
          });
          boutons[b.nom] = bouton;
        });
        statut = L.DomUtil.create("span", "visuellement-cache", div);
        statut.setAttribute("aria-live", "polite");
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
      }
    });
    new Controle().addTo(carte);
    carte.on("moveend", function () { majStationnement(); majPoi(); });

    return {
      basculer: basculer,
      estActif: function (nom) { return !!actifs[nom]; },
      actifs: function () { return BASCULES.map(function (b) { return b.nom; }).filter(function (n) { return actifs[n]; }); },
      noms: BASCULES.map(function (b) { return b.nom; }),
      actualiser: function () { majStationnement(); majPoi(); },
      chargerPoi: chargerPoi,
      montrerLieu: montrerLieu,
      POI_COULEURS: POI_COULEURS
    };
  }

  // ---------------------------------------------------------------- panneaux du bas (téléphone)

  /* Poignée en haut d'un panneau (fiche, itinéraire) : sur téléphone, un appui ou un glissement
     vers le bas réduit le panneau à son titre pour dégager la carte ; vers le haut, il se rouvre.
     La poignée est ajoutée en tête du panneau ; elle est masquée sur ordinateur (CSS). */
  function poignee(panneau) {
    var reduire = function (oui) {
      var b = panneau.querySelector(":scope > .poignee");
      panneau.classList.toggle("reduit", oui);
      b.setAttribute("aria-expanded", oui ? "false" : "true");
      b.setAttribute("aria-label", oui ? "Agrandir le panneau" : "Réduire le panneau pour voir la carte");
      if (!oui) panneau.scrollTop = 0;
    };
    if (!panneau.querySelector(":scope > .poignee")) {     // le contenu d'une fiche est réécrit à chaque ouverture
      var b = document.createElement("button");
      b.type = "button"; b.className = "poignee";
      b.addEventListener("click", function () { reduire(!panneau.classList.contains("reduit")); });
      panneau.insertBefore(b, panneau.firstChild);
    }
    reduire(false);
    if (panneau._poignee) return;                         // gestes branchés une seule fois par panneau
    panneau._poignee = true;
    // Panneau réduit : un appui sur le titre le rouvre
    panneau.addEventListener("click", function (e) {
      if (panneau.classList.contains("reduit") && e.target.closest(".fiche-tete") && !e.target.closest("button")) reduire(false);
    });
    // Glissement du doigt sur la poignée ou le titre
    var y0 = null;
    panneau.addEventListener("touchstart", function (e) {
      y0 = e.target.closest(".poignee, .fiche-tete") ? e.touches[0].clientY : null;
    }, { passive: true });
    panneau.addEventListener("touchend", function (e) {
      if (y0 == null) return;
      var dy = e.changedTouches[0].clientY - y0;
      y0 = null;
      if (dy > 40) reduire(true);
      else if (dy < -40) reduire(false);
    }, { passive: true });
  }

  /* Champ d'adresse avec suggestions (Base Adresse Nationale, via la Géoplateforme de l'IGN),
     utilisé par l'itinéraire et la page d'accueil. surChoix({ lat, lon, nom } | { maPosition: true }) */
  function champAdresse(champ, liste, avecMaPosition, surChoix, surErreur) {
    var resultats = [], actif = -1, minuterie = null, requete = 0;
    function fermer() { liste.hidden = true; liste.innerHTML = ""; champ.setAttribute("aria-expanded", "false"); actif = -1; }
    function afficher() {
      liste.innerHTML = resultats.map(function (r, i) {
        return '<li role="option" id="' + liste.id + "-" + i + '" aria-selected="' + (i === actif) + '" data-i="' + i + '">' +
          (r.maPosition ? '<span class="sugg-position">Ma position</span>'
            : echapper(r.nom) + (r.detail ? ' <span class="sugg-detail">' + echapper(r.detail) + "</span>" : "")) + "</li>";
      }).join("");
      liste.hidden = !resultats.length;
      champ.setAttribute("aria-expanded", resultats.length ? "true" : "false");
      if (actif >= 0) champ.setAttribute("aria-activedescendant", liste.id + "-" + actif);
      else champ.removeAttribute("aria-activedescendant");
    }
    function choisir(i) {
      var r = resultats[i];
      if (!r) return;
      champ.value = r.maPosition ? "Ma position" : r.nom;
      fermer();
      surChoix(r);
    }
    function chercher() {
      var texte = champ.value.trim();
      var base = avecMaPosition ? [{ maPosition: true }] : [];
      if (texte.length < 3 || /^ma position$/i.test(texte)) {
        resultats = !texte || /^ma pos/i.test(texte) ? base : []; actif = -1; afficher(); return;
      }
      var n = ++requete;
      fetch("https://data.geopf.fr/geocodage/search?limit=5&autocomplete=1&q=" + encodeURIComponent(texte)).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (j) {
        if (n !== requete) return;
        resultats = (/^ma pos/i.test(texte) && avecMaPosition ? base : []).concat((j.features || []).map(function (f) {
          var p = f.properties;
          return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
                   nom: p.label, detail: p.type === "municipality" ? (p.context || "") : "" };
        }));
        actif = -1; afficher();
      }).catch(function () {
        if (n !== requete) return;
        resultats = []; afficher();
        if (surErreur) surErreur();
      });
    }
    champ.setAttribute("role", "combobox");
    champ.setAttribute("aria-autocomplete", "list");
    champ.setAttribute("aria-controls", liste.id);
    champ.setAttribute("aria-expanded", "false");
    champ.addEventListener("input", function () {
      champ.dataset.choisi = "";
      surChoix(null);
      clearTimeout(minuterie);
      minuterie = setTimeout(chercher, 250);
    });
    champ.addEventListener("focus", function () { if (!champ.value) chercher(); });
    champ.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" && resultats.length) { actif = (actif + 1) % resultats.length; afficher(); e.preventDefault(); }
      else if (e.key === "ArrowUp" && resultats.length) { actif = (actif - 1 + resultats.length) % resultats.length; afficher(); e.preventDefault(); }
      else if (e.key === "Enter" && !liste.hidden) { choisir(actif >= 0 ? actif : 0); e.preventDefault(); }
      else if (e.key === "Escape") fermer();
    });
    champ.addEventListener("blur", function () { setTimeout(fermer, 150); });
    liste.addEventListener("mousedown", function (e) {
      var li = e.target.closest("li[data-i]");
      if (li) { e.preventDefault(); choisir(Number(li.getAttribute("data-i"))); }
    });
  }

  window.CVF = {
    poignee: poignee,
    champAdresse: champAdresse,
    COULEURS: COULEURS, COULEUR_INDISPO: COULEUR_INDISPO,
    echapper: echapper, ordinal: ordinal, nombre: nombre, dateFr: dateFr,
    seuilsQuantiles: seuilsQuantiles, classe: classe, couleur: couleur,
    fichier: fichier, creerCarte: creerCarte, creerCalques: creerCalques
  };
})();
