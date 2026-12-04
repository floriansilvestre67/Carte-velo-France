/* Carte Vélo France — la carte (carte.html).
   Départements colorés selon le score vélo sur 20 (trois critères ;
   pour les communes, calculé par le pipeline entre toutes les communes de métropole), recherche
   de ville ou de département, fiche courte au clic avec « Plus de détails » (js/fiches.js), et les
   quatre calques (js/commun.js). */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var echapper = CVF.echapper, ordinal = CVF.ordinal, nombre = CVF.nombre;

  var ZOOM_COMMUNES = 10;     // à partir de ce zoom, les communes sont cliquables

  var etat = { geo: null, seuils: [], couches: {}, selection: null, ville: null, calqueVille: null,
               calqueCommunes: null, communesChargees: {}, itineraire: false,
               lieu: null, repereLieu: null };   // lieu : adresse ou position venue de la page d'accueil

  var carte = CVF.creerCarte("carte");
  carte.zoomControl.setPosition("bottomright");
  var calques = null, recherche = null;

  /* Points d'accroche pour l'itinéraire (js/itineraire.js) */
  CVF.page = {
    carte: carte,
    pret: null,                                    // promesse : données de base chargées
    departements: function () { return etat.geo; },
    // Mode itinéraire : départements estompés, fiche fermée, clics sur la carte ignorés
    modeItineraire: function (actif) {
      etat.itineraire = !!actif;
      if (actif) {
        if (etat.ville) choisirVille(null);
        etat.selection = null;
        $("fiche-courte").hidden = true;
        if (recherche) recherche.afficher("");
      }
      if (etat.calqueDeps) recolorer();
      document.body.classList.toggle("mode-itineraire", !!actif);
      majAdresse();
    },
    majAdresse: function () { majAdresse(); },
    lieu: function () { return etat.lieu; },          // pour proposer ce lieu comme départ d'un itinéraire
    adresseItineraire: null
  };

  function proprietes() { return etat.geo.features.map(function (f) { return f.properties; }); }
  function dep(code) { return proprietes().find(function (p) { return p.code === code; }); }
  function couleur(v) { return CVF.couleur(v, etat.seuils); }

  // ---------------------------------------------------------------- départements

  function opacite() {
    var z = carte.getZoom();
    return z <= 7 ? 0.82 : z <= 8 ? 0.6 : z <= 10 ? 0.35 : 0.15;
  }

  function style(feature) {
    var p = feature.properties;
    if (etat.ville || etat.itineraire) return { fillOpacity: 0, color: "#55636a", weight: 0.6, opacity: 0.35 };
    var choisi = p.code === etat.selection;
    return { fillColor: couleur(p.score), fillOpacity: opacite(), opacity: 1,
             color: choisi ? "#1f2a2e" : "#ffffff", weight: choisi ? 3 : 0.8 };
  }

  function recolorer() {
    etat.calqueDeps.setStyle(style);
    if (etat.selection && etat.couches[etat.selection]) etat.couches[etat.selection].bringToFront();
  }

  function dessinerDepartements() {
    etat.calqueDeps = L.geoJSON(etat.geo, {
      style: style,
      onEachFeature: function (f, couche) {
        etat.couches[f.properties.code] = couche;
        couche.bindTooltip(function () {
          var p = f.properties;
          return "<strong>" + echapper(p.nom) + "</strong>" +
            (p.score != null ? "Score vélo : " + nombre(p.score, 1) + " / 20" : "<em>Score indisponible</em>");
        }, { sticky: true, className: "info-dep", direction: "top", offset: [0, -8] });
        couche.on({
          mouseover: function () { if (!etat.ville && !etat.itineraire && f.properties.code !== etat.selection) couche.setStyle({ weight: 2, color: "#1f2a2e" }); },
          mouseout: function () { couche.setStyle(style(f)); },
          click: function () { if (!etat.itineraire) choisirDepartement(f.properties.code, true); }
        });
      }
    }).addTo(carte);
    carte.on("zoomend", recolorer);
    cadrerFrance();
    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        carte.invalidateSize();
        var t = carte.getSize();
        if (etat.cadrageEnAttente && t.x > 0 && t.y > 0) { etat.cadrageEnAttente = false; recadrer(); }
      }).observe($("carte"));
    }
  }

  function cadrerFrance() {
    var t = carte.getSize();
    if (!(t.x > 0 && t.y > 0)) { etat.cadrageEnAttente = true; return; }
    carte.fitBounds(etat.calqueDeps.getBounds(), { padding: [10, 10], maxZoom: 7 });
  }

  function recadrer() {
    if (etat.calqueVille) carte.fitBounds(etat.calqueVille.getBounds(), { padding: [40, 40], maxZoom: 13 });
    else if (etat.selection && etat.couches[etat.selection]) carte.fitBounds(etat.couches[etat.selection].getBounds(), { padding: [30, 30], maxZoom: 9 });
    else cadrerFrance();
  }

  /* Zoom sur une zone, en laissant de la place à la fiche : à gauche sur ordinateur, en bas sur téléphone */
  function centrerSur(bornes, zoomMax) {
    var t = carte.getSize();
    if (!(t.x > 0 && t.y > 0)) { etat.cadrageEnAttente = true; return; }
    var telephone = window.matchMedia("(max-width: 700px)").matches;
    var o = telephone
      ? { paddingTopLeft: [16, 70], paddingBottomRight: [Math.min(150, t.x * 0.38), Math.round(t.y * 0.45)] }   // à droite : boutons des calques
      : { paddingTopLeft: [Math.min(380, t.x * 0.4), 40], paddingBottomRight: [70, 40] };
    o.maxZoom = zoomMax;
    // À l'ouverture de la page, la carte peut être en train de zoomer sur la France : la fin de cette
    // animation écraserait notre cadrage (position, adresse, ville), on attend donc qu'elle se termine.
    if (carte._animatingZoom) { carte.once("zoomend", function () { centrerSur(bornes, zoomMax); }); return; }
    if (document.hidden) carte.fitBounds(bornes, L.extend(o, { animate: false }));
    else carte.flyToBounds(bornes, L.extend(o, { duration: 0.6 }));
  }

  function departementsVisibles() {
    var b = carte.getBounds(), deps = [];
    Object.keys(etat.couches).forEach(function (c) { if (b.intersects(etat.couches[c].getBounds())) deps.push(c); });
    if (etat.ville) deps.push(RechercheVille.departement(etat.ville));
    return deps.filter(function (d, i) { return deps.indexOf(d) === i; });
  }

  // ---------------------------------------------------------------- légende

  function dessinerLegende() {
    $("legende-bande").innerHTML = CVF.COULEURS.map(function (c) { return '<span style="background:' + c + '"></span>'; }).join("");
  }

  // ---------------------------------------------------------------- fiche courte

  /* « 12e sur 34 935 », « 3e ex æquo sur 96 » */
  function texteRang(rang, exAequo, sur) {
    return ordinal(rang) + (exAequo ? " ex æquo" : "") + " sur " + nombre(sur);
  }

  // Les trois critères du score vélo : aménagements, stations de vélos en libre-service, stationnement.
  // detail(cible) : dessine la fiche complète sous le bouton « Plus de détails » (au premier dépliage).
  function fiche(titre, sousTitre, score, rang, km, stations, places, detail) {
    var el = $("fiche-courte");
    var indispo = '<span class="indispo">indisponible</span>';
    el.innerHTML =
      '<div class="fiche-tete"><h2>' + echapper(titre) + (sousTitre ? ' <span class="code">' + echapper(sousTitre) + "</span>" : "") + "</h2>" +
      '<button type="button" class="bouton-fermer" id="fermer-fiche-courte" aria-label="Fermer">×</button></div>' +
      (score != null
        ? '<p class="score-court"><span class="valeur">' + nombre(score, 1) + '</span><span class="unite">/ 20</span></p>' +
          '<p class="rang-court">' + echapper(rang) + "</p>"
        : '<p class="score-court"><span class="indispo">Score vélo indisponible</span></p>') +
      "<dl>" +
      "<div><dt>Aménagements cyclables</dt><dd>" + (km != null ? nombre(km, km > 0 && km < 10 ? 1 : 0) + " km" : indispo) + "</dd></div>" +
      "<div><dt>Stations de vélos en libre-service</dt><dd>" + (stations != null ? nombre(stations) : indispo) + "</dd></div>" +
      "<div><dt>Places de stationnement vélo</dt><dd>" + (places != null ? nombre(places) : indispo) + "</dd></div>" +
      "</dl>" +
      '<button type="button" class="bouton-details" id="bouton-details" aria-expanded="false" aria-controls="detail-fiche">' +
      '<span>Plus de détails</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button>' +
      '<div class="fiche detail-fiche" id="detail-fiche" hidden></div>';
    el.hidden = false;
    CVF.poignee(el);                                   // téléphone : réduire la fiche pour voir la carte
    $("fermer-fiche-courte").addEventListener("click", fermer);
    var bouton = $("bouton-details"), cible = $("detail-fiche"), dessine = false;
    var deplier = function (ouvert) {
      etat.detailOuvert = ouvert;                     // gardé d'une fiche à l'autre
      bouton.setAttribute("aria-expanded", ouvert ? "true" : "false");
      bouton.querySelector("span").textContent = ouvert ? "Moins de détails" : "Plus de détails";
      el.classList.toggle("deplie", ouvert);
      cible.hidden = !ouvert;
      if (ouvert && !dessine) { dessine = true; detail(cible); }
    };
    bouton.addEventListener("click", function () { deplier(!etat.detailOuvert); });
    if (etat.detailOuvert) deplier(true);
  }

  function fermer() {
    $("fiche-courte").hidden = true;
    if (etat.ville) choisirVille(null);
    etat.selection = null;
    if (recherche) recherche.afficher("");
    majAdresse();
    recolorer();
    majCommunes();
  }

  function choisirDepartement(code, recentrer) {
    retirerLieu();
    if (etat.ville) choisirVille(null, true);
    var p = dep(code);
    if (!p) return;
    etat.selection = code;
    majAdresse();
    recolorer();
    if (recherche) recherche.afficher(p.nom);
    if (recentrer && etat.couches[code]) centrerSur(etat.couches[code].getBounds(), 10);
    majCommunes();                                     // ses communes deviennent cliquables tout de suite
    // Rang parmi les départements qui ont un score ; ex æquo si un autre a exactement le même score
    var classes = proprietes().filter(function (q) { return q.score != null; });
    var egaux = classes.filter(function (q) { return q.score === p.score; }).length;
    fiche(p.nom, "(" + p.code + ")", p.score,
          p.score != null && p.rangs && p.rangs.score ? texteRang(p.rangs.score, egaux > 1, classes.length) + " départements" : null,
          p.km_total, p.vls_stations, p.stat_places,
          function (cible) { cible.innerHTML = CVF.detailDepartement(p, etat.meta, proprietes); });
  }

  // ---------------------------------------------------------------- ville

  /* Adresse partageable : ?ville=CODE_INSEE ou ?dep=CODE, et &calques=vls,poi… (calques affichés) */
  function majAdresse() {
    var q = etat.ville ? "ville=" + etat.ville : etat.selection ? "dep=" + etat.selection : "";
    if (etat.lieu) {
      var ll = etat.lieu.lat + "," + etat.lieu.lon;
      q += (q ? "&" : "") + (etat.lieu.ici ? "ici=" + ll : "lieu=" + ll + "&ln=" + encodeURIComponent(etat.lieu.nom));
    }
    var actifs = calques ? calques.actifs() : [];
    if (actifs.length) q += (q ? "&" : "") + "calques=" + actifs.join(",");
    // Itinéraire affiché : ses paramètres (départ, arrivée, mode) s'ajoutent à l'adresse
    var it = CVF.page.adresseItineraire ? CVF.page.adresseItineraire() : "";
    if (it) q += (q ? "&" : "") + it;
    history.replaceState(null, "", location.pathname + (q ? "?" + q : ""));
  }

  function choisirVille(code, sansFermer, sansCadrer) {
    if (etat.lieu && code && code !== etat.lieu.ville) retirerLieu();   // autre ville choisie : le repère s'efface
    if (etat.calqueVille) { carte.removeLayer(etat.calqueVille); etat.calqueVille = null; }
    etat.ville = code || null;
    majAdresse();
    if (!etat.ville) {
      if (recherche) recherche.afficher("");
      if (!sansFermer) $("fiche-courte").hidden = true;
      recolorer();
      return;
    }
    var d = RechercheVille.departement(code);
    etat.selection = null;
    recolorer();
    Promise.all([CVF.fichier("communes/" + d + ".json"),
                 CVF.fichier("contours/" + d + ".geojson").catch(function () { return null; })]).then(function (res) {
      if (etat.ville !== code) return;
      var f = res[0], contours = res[1], c = f.communes[code];
      if (!c) throw new Error("commune absente");
      if (recherche) recherche.afficher(c.n || code);
      var forme = contours && contours.features.find(function (x) { return x.properties.code === code; });
      if (forme) {
        // Seule la ville est colorée (selon son score), détourée en trait gras
        etat.calqueVille = L.geoJSON(forme, { interactive: false,
          style: { color: "#1f2a2e", weight: 4, fill: true, fillColor: couleur(c.sc), fillOpacity: 0.35 } }).addTo(carte);
        if (!sansCadrer) centrerSur(etat.calqueVille.getBounds(), 13);
      }
      var sur = (f.score_communes || {}).sur;
      fiche(c.n || code, (dep(d) || {}).nom || "", c.sc,
            c.rg && sur ? texteRang(c.rg, c.eq > 1, sur) + " communes" : null,
            c.km ? c.km.t : null, c.vls ? c.vls.st : null, c.stat ? c.stat.p : null,
            function (cible) {
              CVF.detailVille(cible, f, code, { meta: etat.meta, depProps: dep(d), calques: calques,
                                                estToujoursAffiche: function () { return etat.ville === code; } });
            });
      if (window.matchMedia("(max-width: 700px)").matches) $("fiche-courte").focus({ preventScroll: true });
    }).catch(function () {
      var el = $("fiche-courte");
      el.innerHTML = '<p class="message-erreur" role="alert">La fiche de cette ville n\'a pas pu être chargée.</p>';
      el.hidden = false;
    });
  }

  // ---------------------------------------------------------------- adresse ou position venue de l'accueil

  /* « Ma localisation » choisie dans la recherche : point « Vous êtes ici », zoom, fiche de la commune */
  function allerAMaPosition() {
    var echec = function (t) {
      if (recherche) recherche.afficher("");
      if (CVF.page.annoncer) CVF.page.annoncer(t);
    };
    if (!navigator.geolocation) { echec("Votre navigateur ne permet pas la localisation."); return; }
    navigator.geolocation.getCurrentPosition(function (p) {
      var lat = Math.round(p.coords.latitude * 1e5) / 1e5, lon = Math.round(p.coords.longitude * 1e5) / 1e5;
      if (etat.ville) choisirVille(null, true);
      placerLieu({ lat: lat, lon: lon, ici: true, nom: "Vous êtes ici", ville: null });
      communeDuPoint(lat, lon).then(function (code) {
        if (code && etat.lieu) { etat.lieu.ville = code; choisirVille(code, false, true); }
      });
    }, function (e) {
      echec(e && e.code === 1 ? "Localisation refusée : autorisez-la dans les réglages du navigateur."
        : "Position introuvable pour le moment.");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  }

  function lireCoordonnees(t) {
    var m = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(t || "");
    return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
  }

  /* Repère bien visible : épingle et étiquette pour une adresse, point bleu « Vous êtes ici » pour la position */
  function placerLieu(lieu) {
    retirerLieu();
    etat.lieu = lieu;
    var ll = [lieu.lat, lieu.lon];
    var m = lieu.ici
      ? L.marker(ll, { icon: L.divIcon({ className: "repere-ici", html: "<span></span>", iconSize: [22, 22], iconAnchor: [11, 11] }),
                       keyboard: false, zIndexOffset: 1000 })
      : L.marker(ll, { icon: L.divIcon({ className: "repere-lieu", iconSize: [30, 40], iconAnchor: [15, 38],
                         html: '<svg viewBox="0 0 30 40" aria-hidden="true"><path d="M15 1C7.3 1 1 7.1 1 14.7 1 25 15 39 15 39s14-14 14-24.3C29 7.1 22.7 1 15 1z"/><circle cx="15" cy="14.5" r="5.2"/></svg>' }),
                       title: lieu.nom, keyboard: false, zIndexOffset: 1000 });
    m.bindTooltip(echapper(lieu.nom), { permanent: true, direction: "top", offset: lieu.ici ? [0, -12] : [0, -36],
                                        className: "etiquette-lieu" });
    etat.repereLieu = m.addTo(carte);
    centrerSur(L.latLngBounds([ll, ll]), lieu.ici ? 15 : 16);
    majAdresse();
  }

  function retirerLieu() {
    if (etat.repereLieu) { carte.removeLayer(etat.repereLieu); etat.repereLieu = null; }
    if (etat.lieu) { etat.lieu = null; majAdresse(); }
  }

  /* Commune qui contient un point : cherchée sur place dans les contours (rien n'est envoyé) */
  function dansPolygone(lat, lon, anneaux) {
    var dedans = false;
    anneaux.forEach(function (a) {
      for (var i = 0, j = a.length - 1; i < a.length; j = i++) {
        if ((a[i][1] > lat) !== (a[j][1] > lat) && lon < (a[j][0] - a[i][0]) * (lat - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) dedans = !dedans;
      }
    });
    return dedans;
  }
  function contient(geometrie, lat, lon) {
    var polys = geometrie.type === "Polygon" ? [geometrie.coordinates] : geometrie.type === "MultiPolygon" ? geometrie.coordinates : [];
    return polys.some(function (p) { return dansPolygone(lat, lon, p); });
  }
  function communeDuPoint(lat, lon) {
    var d = etat.geo.features.find(function (f) { return contient(f.geometry, lat, lon); });
    if (!d) return Promise.resolve(null);
    return CVF.fichier("contours/" + d.properties.code + ".geojson").then(function (g) {
      var c = g.features.find(function (f) { return contient(f.geometry, lat, lon); });
      return c ? c.properties.code : null;
    }).catch(function () { return null; });
  }

  // ---------------------------------------------------------------- communes cliquables en zoomant

  /* Communes cliquables : celles du département choisi, et toutes celles visibles à partir du zoom 10.
     Elles sont dessinées dans un calque à part, toujours AU-DESSUS des départements : le département
     choisi (mis en avant) ne peut donc plus intercepter les clics destinés à une ville. */
  function majCommunes() {
    if (!etat.calqueCommunes) {
      carte.createPane("calqueCommunes");
      carte.getPane("calqueCommunes").style.zIndex = 405;          // départements : 400
      etat.calqueCommunes = L.featureGroup().addTo(carte);
    }
    var zoomOk = carte.getZoom() >= ZOOM_COMMUNES;
    // Départements au centre de l'écran seulement (cadre réduit d'un quart de chaque côté) : on évite
    // de charger les communes de voisins à peine visibles ; ils se chargent si l'on se déplace vers eux.
    var centre = carte.getBounds().pad(-0.25);
    var voulus = zoomOk ? Object.keys(etat.couches).filter(function (c) {
      return centre.intersects(etat.couches[c].getBounds());
    }).slice(0, 4) : [];
    if (etat.selection && voulus.indexOf(etat.selection) < 0) voulus.unshift(etat.selection);
    // Communes déjà chargées : affichées si zoom suffisant ou si c'est le département choisi
    Object.keys(etat.communesChargees).forEach(function (d) {
      var g = etat.communesChargees[d];
      if (!g || g === true) return;
      var montrer = zoomOk || d === etat.selection;
      if (montrer && !etat.calqueCommunes.hasLayer(g)) etat.calqueCommunes.addLayer(g);
      if (!montrer && etat.calqueCommunes.hasLayer(g)) etat.calqueCommunes.removeLayer(g);
    });
    voulus.forEach(function (d) {
      if (etat.communesChargees[d]) return;
      etat.communesChargees[d] = true;                                 // chargement en cours
      Promise.all([CVF.fichier("contours/" + d + ".geojson"), CVF.fichier("communes/" + d + ".json")]).then(function (res) {
        var geo = res[0], noms = res[1].communes;
        var g = L.geoJSON(geo, {
          pane: "calqueCommunes",
          style: { color: "#1f2a2e", weight: 0, opacity: 0, fill: true, fillOpacity: 0 },
          onEachFeature: function (f, couche) {
            var c = noms[f.properties.code] || {};
            couche.bindTooltip("<strong>" + echapper(c.n || f.properties.code) + "</strong>" +
              (c.sc != null ? "Score vélo : " + nombre(c.sc, 1) + " / 20" : "<em>Score indisponible</em>"),
              { sticky: true, className: "info-dep", direction: "top" });
            couche.on({
              mouseover: function () { couche.setStyle({ weight: 1.5, opacity: 0.8 }); },
              mouseout: function () { couche.setStyle({ weight: 0, opacity: 0 }); },
              click: function (e) { L.DomEvent.stopPropagation(e); if (!etat.itineraire) choisirVille(f.properties.code); }
            });
          }
        });
        etat.communesChargees[d] = g;
        majCommunes();                                                 // l'affiche si elle est toujours utile
      }).catch(function () { delete etat.communesChargees[d]; });
    });
  }

  // ---------------------------------------------------------------- pop-ups des lieux et des stations

  /* Une pop-up de la carte ne peut pas passer devant la fiche (elle est dessinée dans la carte) :
     on déplace donc la carte pour qu'elle s'ouvre dans la partie visible, à côté de la fiche
     (ordinateur) ou au-dessus d'elle (téléphone). Sur téléphone, « Plus de détails » se replie
     d'abord pour libérer de la place. */
  function placerPopupHorsFiche(e) {
    var fiche = $("fiche-courte");
    if (!fiche || fiche.hidden) return;
    var bouton = $("bouton-details");
    var telephone = window.matchMedia("(max-width: 700px)").matches;
    if (telephone && bouton && bouton.getAttribute("aria-expanded") === "true") bouton.click();
    var m = $("carte").getBoundingClientRect(), f = fiche.getBoundingClientRect();
    var marge = 12, hautGauche = [marge, marge], basDroite = [marge, marge];
    if (f.top - m.top > m.height * 0.35) {
      basDroite[1] = Math.max(marge, m.bottom - f.top + marge);       // fiche en bas (téléphone)
    } else {
      hautGauche[0] = Math.max(marge, f.right - m.left + marge);      // fiche à gauche (ordinateur)
    }
    e.popup.options.autoPanPaddingTopLeft = L.point(hautGauche);
    e.popup.options.autoPanPaddingBottomRight = L.point(basDroite);
    e.popup.update();                                                 // recalcule la position avec ces marges
  }

  // ---------------------------------------------------------------- démarrage

  CVF.page.pret = Promise.all([
    fetch("data/departements.geojson").then(function (r) { if (!r.ok) throw new Error("geo"); return r.json(); }),
    fetch("data/meta.json").then(function (r) { if (!r.ok) throw new Error("meta"); return r.json(); })
  ]).then(function (res) {
    var geo = res[0];
    etat.meta = res[1];
    etat.geo = geo;
    etat.seuils = CVF.seuilsQuantiles(proprietes().map(function (p) { return p.score; }));
    dessinerDepartements();
    dessinerLegende();
    calques = CVF.creerCalques(carte, { departementsVisibles: departementsVisibles,
                                        villeActive: function () { return !!etat.ville; },
                                        legendes: $("legendes-calques"),
                                        surChangement: majAdresse });
    // Recherche : communes et départements (nom ou numéro)
    recherche = RechercheVille.attacher($("recherche-ville"), $("suggestions-ville"), function (v) {
      if (v.type === "position") allerAMaPosition();
      else if (v.type === "departement") choisirDepartement(v.code, true);
      else choisirVille(v.entiere || v.code);
    }, { departements: function () { return proprietes().map(function (p) { return { code: p.code, nom: p.nom }; }); },
         maPosition: true });
    carte.on("moveend", majCommunes);
    carte.on("popupopen", placerPopupHorsFiche);
    // Pendant qu'une pop-up est ouverte, les infobulles de survol (département, commune) sont masquées
    carte.on("popupopen", function () { carte.getContainer().classList.add("popup-ouverte"); });
    carte.on("popupclose", function () { carte.getContainer().classList.remove("popup-ouverte"); });
    // Adresse : ?ville=…, ?dep=… ; anciens liens de la carte détaillée : #dep=…
    var q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    var ville = q.get("ville"), depDemande = q.get("dep") || h.get("dep");
    // Calques demandés (cases cochées sur la page d'accueil, ou adresse partagée)
    (q.get("calques") || "").split(",").forEach(function (nom) {
      if (calques.noms.indexOf(nom) >= 0) calques.basculer(nom, true);
    });
    var lieu = lireCoordonnees(q.get("lieu")), ici = lireCoordonnees(q.get("ici"));
    if (q.get("de") && (q.get("a") || q.get("prise"))) { /* itinéraire partagé : ouvert par js/itineraire.js */ }
    else if (lieu || ici) {
      // Adresse ou position choisie sur la page d'accueil : repère bien visible, zoom dessus,
      // et fiche de la commune (sans recadrer sur toute la commune)
      var p = lieu || ici;
      placerLieu({ lat: p.lat, lon: p.lon, ici: !lieu, nom: lieu ? (q.get("ln") || "Adresse choisie") : "Vous êtes ici",
                   ville: ville && /^[0-9AB]{5}$/i.test(ville) ? ville.toUpperCase() : null });
      if (etat.lieu.ville) choisirVille(etat.lieu.ville, false, true);
      else communeDuPoint(p.lat, p.lon).then(function (code) {
        if (code && etat.lieu) { etat.lieu.ville = code; choisirVille(code, false, true); }
      });
    }
    else if (ville && /^[0-9AB]{5}$/i.test(ville)) choisirVille(ville.toUpperCase());
    else if (depDemande && dep(depDemande.toUpperCase())) choisirDepartement(depDemande.toUpperCase(), true);
  }).catch(function (e) {
    if (window.console) console.error(e);
    $("legende-simple").innerHTML = '<p class="message-erreur" role="alert">Les données n\'ont pas pu être chargées. Réessayez dans quelques minutes.</p>';
  });
})();
