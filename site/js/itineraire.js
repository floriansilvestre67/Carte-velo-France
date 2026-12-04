/* Carte Vélo France — itinéraire à vélo et position en direct (carte.html).

   - « Me localiser » : position du navigateur (avec son autorisation), suivie en direct.
     La position reste sur l'appareil : elle ne sert qu'à centrer la carte ou de point de départ.
   - « Itinéraire » : départ et arrivée (adresse ou « Ma position »), trois modes :
       le plus sûr (profil BRouter « safety »), le plus rapide (« fastbike »),
       touristique (le plus sûr, en passant par 3 à 5 lieux à visiter proches du trajet).
   - Résultat : tracé, ligne de résumé ; « Plus de détails » (types d'aménagements empruntés,
     dénivelé, étapes, vélos en libre-service et stationnement près des extrémités) ;
     « Partager / Exporter » (lien de l'itinéraire, fichier GPX).

   Services extérieurs (les seuls du site, avec les fonds de carte) :
     - BRouter (brouter.de), calcul d'itinéraire vélo sur les données OpenStreetMap ;
     - Géoplateforme de l'IGN (data.geopf.fr), recherche d'adresses de la Base Adresse Nationale.
   Nécessite js/commun.js et js/accueil.js (CVF.page). */
(function () {
  "use strict";

  if (!window.CVF || !CVF.page) return;
  var carte = CVF.page.carte, echapper = CVF.echapper, nombre = CVF.nombre;
  var $ = function (id) { return document.getElementById(id); };

  var URL_BROUTER = "https://brouter.de/brouter";
  var URL_ADRESSES = "https://data.geopf.fr/geocodage/search";
  var MODES = {
    sur: { libelle: "Le plus sûr", profil: "safety" },
    rapide: { libelle: "Le plus rapide", profil: "fastbike" },
    touristique: { libelle: "Touristique", profil: "safety" }
  };
  var DETOURS = { petit: { libelle: "Petit détour", part: 0.2 }, balade: { libelle: "Balade", part: 0.5 } };
  // Types de lieux proposés comme étapes (numéros de catégorie des fichiers poi/*.json)
  var TYPES_LIEUX = [
    { nom: "musees", libelle: "Musées", categories: [0] },
    { nom: "monuments", libelle: "Monuments", categories: [1, 2] },
    { nom: "jardins", libelle: "Parcs et jardins", categories: [3] },
    { nom: "nature", libelle: "Nature et points de vue", categories: [4] }
  ];
  var DISTANCE_LIEU = 1000;       // un lieu à visiter doit être à moins de 1 km du trajet direct
  var ETAPES_MAX = 5;
  var DEPARTEMENTS_MAX = 6;       // au-delà, le mode touristique ne charge pas tous les lieux
  var RAYON_VLS = 300, RAYON_STATIONNEMENT = 200;   // en mètres, autour du départ et de l'arrivée

  // ---------------------------------------------------------------- outils géographiques

  function distance(a, b) {          // a, b : [lat, lon] ; en mètres (approximation plane, suffisante ici)
    var x = (b[1] - a[1]) * 111320 * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180);
    var y = (b[0] - a[0]) * 110540;
    return Math.sqrt(x * x + y * y);
  }

  /* Distance d'un point à une ligne, et position du point le plus proche le long de la ligne (en m) */
  function projeter(point, ligne, cumul) {
    var lat0 = point[0] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
    var px = point[1] * kx, py = point[0] * ky, meilleur = { d: Infinity, le_long: 0 };
    for (var i = 0; i < ligne.length - 1; i++) {
      var ax = ligne[i][1] * kx, ay = ligne[i][0] * ky, bx = ligne[i + 1][1] * kx, by = ligne[i + 1][0] * ky;
      var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      var qx = ax + t * dx, qy = ay + t * dy, d = Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
      if (d < meilleur.d) meilleur = { d: d, le_long: cumul[i] + t * Math.sqrt(l2) };
    }
    return meilleur;
  }

  function dansPolygone(lat, lon, anneaux) {
    var dedans = false;
    anneaux.forEach(function (anneau) {
      for (var i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
        var xi = anneau[i][0], yi = anneau[i][1], xj = anneau[j][0], yj = anneau[j][1];
        if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) dedans = !dedans;
      }
    });
    return dedans;
  }

  /* Code du département qui contient le point (contours de data/departements.geojson) */
  function departementDe(lat, lon) {
    var geo = CVF.page.departements();
    if (!geo) return null;
    for (var i = 0; i < geo.features.length; i++) {
      var g = geo.features[i].geometry;
      var polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      for (var k = 0; k < polys.length; k++) if (dansPolygone(lat, lon, polys[k])) return geo.features[i].properties.code;
    }
    return null;
  }

  function km(m) { return nombre(m / 1000, m < 10000 ? 1 : 0) + " km"; }
  function duree(s) {
    var min = Math.max(1, Math.round(s / 60));
    return min < 60 ? min + " min" : Math.floor(min / 60) + " h " + String(min % 60).padStart(2, "0");
  }
  function cinq(x) { return Math.round(x * 1e5) / 1e5; }

  // ---------------------------------------------------------------- petit message sur la carte

  var minuterieMessage = null;
  function annoncer(texte) {
    var el = $("message-carte");
    if (!el) {
      el = document.createElement("p");
      el.id = "message-carte"; el.className = "message-carte"; el.setAttribute("role", "status");
      document.querySelector(".accueil").appendChild(el);
    }
    el.textContent = texte;
    el.hidden = false;
    clearTimeout(minuterieMessage);
    minuterieMessage = setTimeout(function () { el.hidden = true; }, 6000);
  }

  CVF.page.annoncer = annoncer;          // utilisé aussi par la recherche (« Ma localisation »)

  // ---------------------------------------------------------------- « Me localiser »

  var position = { suivi: null, derniere: null, point: null, cercle: null, recentrer: false };

  function dessinerPosition(p) {
    var ll = [p.coords.latitude, p.coords.longitude];
    position.derniere = { lat: ll[0], lon: ll[1], precision: p.coords.accuracy };
    if (!position.point) {
      position.cercle = L.circle(ll, { radius: p.coords.accuracy, interactive: false, weight: 1,
        color: "#1a73e8", fillColor: "#1a73e8", fillOpacity: 0.12 }).addTo(carte);
      position.point = L.circleMarker(ll, { radius: 8, weight: 3, color: "#ffffff", fillColor: "#1a73e8",
        fillOpacity: 1, interactive: false }).addTo(carte);
    } else {
      position.point.setLatLng(ll);
      position.cercle.setLatLng(ll).setRadius(p.coords.accuracy);
    }
    if (position.recentrer) { position.recentrer = false; carte.setView(ll, Math.max(carte.getZoom(), 15)); }
  }

  function erreurPosition(e) {
    arreterSuivi();
    annoncer(e && e.code === 1
      ? "Localisation refusée. Autorisez-la dans les réglages du navigateur pour utiliser « Me localiser »."
      : "Position introuvable pour le moment. Réessayez dans un endroit dégagé.");
  }

  function demarrerSuivi() {
    if (!navigator.geolocation) { annoncer("Votre navigateur ne permet pas la localisation."); return false; }
    position.recentrer = true;
    position.suivi = navigator.geolocation.watchPosition(dessinerPosition, erreurPosition,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    boutonPosition.setAttribute("aria-pressed", "true");
    return true;
  }

  function arreterSuivi() {
    if (position.suivi != null) navigator.geolocation.clearWatch(position.suivi);
    position.suivi = null;
    if (position.point) { carte.removeLayer(position.point); carte.removeLayer(position.cercle); }
    position.point = position.cercle = null;
    boutonPosition.setAttribute("aria-pressed", "false");
  }

  /* Position actuelle, pour « Ma position » comme départ (sans forcément suivre en continu) */
  function positionActuelle() {
    if (position.suivi != null && position.derniere) return Promise.resolve(position.derniere);
    return new Promise(function (ok, ko) {
      if (!navigator.geolocation) { ko(new Error("Votre navigateur ne permet pas la localisation.")); return; }
      navigator.geolocation.getCurrentPosition(function (p) {
        ok({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy });
      }, function (e) {
        ko(new Error(e && e.code === 1 ? "Localisation refusée par le navigateur." : "Position introuvable pour le moment."));
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    });
  }

  var boutonPosition;
  var ControlePosition = L.Control.extend({
    options: { position: "bottomright" },
    onAdd: function () {
      var div = L.DomUtil.create("div", "leaflet-bar controle-position");
      boutonPosition = L.DomUtil.create("button", "", div);
      boutonPosition.type = "button";
      boutonPosition.title = "Me localiser";
      boutonPosition.setAttribute("aria-label", "Me localiser");
      boutonPosition.setAttribute("aria-pressed", "false");
      boutonPosition.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.2"/>' +
        '<circle cx="10" cy="10" r="6.5"/><path d="M10 1.5v2.5M10 16v2.5M1.5 10H4M16 10h2.5"/></svg>';
      L.DomEvent.disableClickPropagation(div);
      // Chaque appui ramène la carte sur votre position (le suivi démarre au premier appui)
      L.DomEvent.on(boutonPosition, "click", function () {
        if (position.suivi == null) { demarrerSuivi(); return; }
        if (position.derniere) carte.setView([position.derniere.lat, position.derniere.lon], Math.max(carte.getZoom(), 15));
        else position.recentrer = true;                      // position pas encore connue : recentrage à son arrivée
      });
      return div;
    }
  });
  new ControlePosition().addTo(carte);

  // ---------------------------------------------------------------- recherche d'adresse (BAN)

  function champAdresse(champ, liste, avecMaPosition, surChoix) {
    CVF.champAdresse(champ, liste, avecMaPosition, surChoix, function () {
      annoncer("La recherche d'adresses ne répond pas pour le moment.");
    });
  }

  // ---------------------------------------------------------------- calcul BRouter

  /* Appel à BRouter. En cas d'erreur passagère du serveur (pas de réponse, erreur interne, calcul
     abandonné), un seul nouvel essai est fait 2 secondes plus tard : un trajet qui réussit du premier
     coup n'est donc jamais ralenti. Pas de nouvel essai quand le serveur dit être saturé ou qu'il
     n'existe pas de trajet : réessayer ne changerait rien. */
  function appelerBRouter(points, profil) {
    var lonlats = points.map(function (p) { return cinq(p.lon) + "," + cinq(p.lat); }).join("|");
    var longueur = 0;
    for (var i = 1; i < points.length; i++) longueur += distance([points[i - 1].lat, points[i - 1].lon], [points[i].lat, points[i].lon]);
    var echec = longueur > 50000
      ? "Le service n'a pas pu calculer ce long trajet pour le moment. Réessayez dans un instant, ou découpez-le en plusieurs étapes."
      : "Le calcul de l'itinéraire a échoué. Réessayez dans un instant.";
    var passager = function (message) { var e = new Error(message); e.passager = true; return e; };
    var essai = function () {
      return fetch(URL_BROUTER + "?lonlats=" + lonlats + "&profile=" + profil + "&alternativeidx=0&format=geojson")
        .catch(function () { throw passager(longueur > 50000 ? echec : "Le service de calcul d'itinéraire (BRouter) ne répond pas. Réessayez dans un instant."); })
        .then(function (r) {
          if (r.ok) return r.json().catch(function () { throw passager(echec); });
          return r.text().then(function (t) {
            if (r.status === 403 || r.status === 429 || /retry later/i.test(t)) {
              throw new Error("Le service de calcul d'itinéraire (BRouter) est très sollicité. Réessayez dans une minute.");
            }
            if (/not mapped|no route|position not/i.test(t)) {
              throw new Error("Aucun itinéraire à vélo trouvé entre ces deux points (point de départ ou d'arrivée trop loin d'une voie praticable).");
            }
            throw passager(echec);
          });
        });
    };
    return essai().catch(function (e) {
      if (!e.passager) throw e;
      return new Promise(function (ok) { setTimeout(ok, 2000); }).then(essai);
    }).then(lireTrajet);
  }

  /* Types d'aménagement d'un tronçon, d'après les attributs OpenStreetMap (WayTags) que renvoie BRouter */
  function typeAmenagement(tags) {
    var t = {};
    String(tags || "").split(" ").forEach(function (kv) { var i = kv.indexOf("="); if (i > 0) t[kv.slice(0, i)] = kv.slice(i + 1); });
    var cotes = ["cycleway", "cycleway:both", "cycleway:right", "cycleway:left"].map(function (k) { return t[k] || ""; }).join(" ");
    if (t.highway === "cycleway" || /\b(opposite_)?track\b/.test(cotes) ||
        (/^(path|footway|track|bridleway)$/.test(t.highway || "") && t.bicycle === "designated")) return "piste";
    if (/\b(opposite_)?lane\b/.test(cotes)) return "bande";
    if (/share_busway|shared_lane|\bopposite\b/.test(cotes) || t.bicycle_road === "yes" || t.cyclestreet === "yes") return "partagee";
    return "aucun";
  }

  function lireTrajet(geojson) {
    var f = geojson.features && geojson.features[0];
    if (!f) throw new Error("Le calcul de l'itinéraire a échoué. Réessayez dans un instant.");
    var p = f.properties, ligne = f.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
    var cumul = [0];
    for (var i = 1; i < ligne.length; i++) cumul.push(cumul[i - 1] + distance(ligne[i - 1], ligne[i]));
    var parType = { piste: 0, bande: 0, partagee: 0, aucun: 0 };
    var msgs = p.messages || [], tete = msgs[0] || [];
    var iDist = tete.indexOf("Distance"), iTags = tete.indexOf("WayTags");
    msgs.slice(1).forEach(function (m) { parType[typeAmenagement(m[iTags])] += Number(m[iDist]) || 0; });
    var totalTypes = parType.piste + parType.bande + parType.partagee + parType.aucun;
    return {
      ligne: ligne, cumul: cumul,
      longueur: Number(p["track-length"]) || cumul[cumul.length - 1],
      temps: Number(p["total-time"]) || null,
      montee: p["filtered ascend"] != null ? Number(p["filtered ascend"]) : null,
      parType: totalTypes ? parType : null, totalTypes: totalTypes
    };
  }

  // ---------------------------------------------------------------- étapes du trajet touristique

  // Même ordre que les « lieux à voir » des fiches de ville : musées de France, monuments classés, puis le reste
  var PRIORITES = { "musée de France": 0, "classé MH": 1, "jardin remarquable": 2, "inscrit MH": 3 };
  function prioriteLieu(statut) { return PRIORITES[statut] != null ? PRIORITES[statut] : 4; }

  /* Lieux à visiter à moins de 1 km du trajet direct, dans les types choisis */
  function lieuxProches(direct, types) {
    var deps = [];
    var pas = Math.max(1, Math.floor(direct.ligne.length / 60));
    for (var i = 0; i < direct.ligne.length; i += pas) {
      var d = departementDe(direct.ligne[i][0], direct.ligne[i][1]);
      if (d && deps.indexOf(d) < 0) deps.push(d);
    }
    var dFin = departementDe(direct.ligne[direct.ligne.length - 1][0], direct.ligne[direct.ligne.length - 1][1]);
    if (dFin && deps.indexOf(dFin) < 0) deps.push(dFin);
    var limite = deps.length > DEPARTEMENTS_MAX;
    var categories = [];
    TYPES_LIEUX.forEach(function (t) { if (types.indexOf(t.nom) >= 0) categories = categories.concat(t.categories); });
    // Cadre du trajet élargi de 1 km : premier tri rapide avant le calcul de distance
    var lats = direct.ligne.map(function (p) { return p[0]; }), lons = direct.ligne.map(function (p) { return p[1]; });
    var marge = 0.012, s = Math.min.apply(null, lats) - marge, n = Math.max.apply(null, lats) + marge;
    var o = Math.min.apply(null, lons) - marge * 1.5, e = Math.max.apply(null, lons) + marge * 1.5;
    return Promise.all(deps.slice(0, DEPARTEMENTS_MAX).map(function (d) {
      return CVF.fichier("poi/" + d + ".json").catch(function () { return null; });
    })).then(function (fichiers) {
      var lieux = [], vus = {};
      fichiers.forEach(function (f) {
        if (!f) return;
        f.points.forEach(function (p) {
          var k = {}; f.champs.forEach(function (c, i) { k[c] = p[i]; });
          if (categories.indexOf(k.categorie) < 0 || k.lat < s || k.lat > n || k.lon < o || k.lon > e) return;
          var cle = k.lat + "," + k.lon + "," + k.nom;
          if (vus[cle]) return;
          vus[cle] = true;
          var pr = projeter([k.lat, k.lon], direct.ligne, direct.cumul);
          if (pr.d > DISTANCE_LIEU) return;
          lieux.push({ lat: k.lat, lon: k.lon, nom: k.nom, categorie: f.categories[k.categorie], statut: k.statut,
                       description: k.description, lien: k.lien, ecart: pr.d, le_long: pr.le_long,
                       priorite: prioriteLieu(k.statut) });
        });
      });
      return { lieux: lieux, limite: limite };
    });
  }

  /* Choix des étapes : les plus remarquables d'abord, espacées le long du trajet, dans le budget de détour */
  function choisirEtapes(lieux, direct, partDetour) {
    var budget = direct.longueur * partDetour, depense = 0, choisis = [];
    var ecartMin = Math.max(500, direct.longueur / 12);
    var tries = lieux.filter(function (l) { return l.le_long > 150 && l.le_long < direct.longueur - 150; })
      .sort(function (a, b) { return a.priorite - b.priorite || a.ecart - b.ecart; });
    for (var i = 0; i < tries.length && choisis.length < ETAPES_MAX; i++) {
      var l = tries[i], cout = 2 * l.ecart * 1.4 + 150;
      if (depense + cout > budget) continue;
      if (choisis.some(function (c) { return Math.abs(c.le_long - l.le_long) < ecartMin; })) continue;
      choisis.push(l);
      depense += cout;
    }
    return choisis.sort(function (a, b) { return a.le_long - b.le_long; });
  }

  // ---------------------------------------------------------------- interface

  var etat = { depart: null, arrivee: null, mode: "sur", detour: "petit", types: TYPES_LIEUX.map(function (t) { return t.nom; }),
               resultat: null, direct: null, etapes: [], candidats: [], couche: null, marqueurs: null, autour: null,
               detailOuvert: false, calcul: 0,
               prise: null, depot: null,
               lieuxAjoutes: [] };        // lieux à visiter ajoutés depuis leur fiche (toujours gardés comme étapes)   // stations de vélos en libre-service : où l'on prend / dépose le vélo

  function construirePanneau() {
    var main = document.querySelector(".accueil");
    var bouton = document.createElement("button");
    bouton.type = "button"; bouton.id = "bouton-itineraire"; bouton.className = "bouton-itineraire";
    bouton.setAttribute("aria-expanded", "false"); bouton.setAttribute("aria-controls", "panneau-itineraire");
    bouton.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="15" r="2"/><circle cx="15" cy="5" r="2"/>' +
      '<path d="M7 15h5.5a2.5 2.5 0 0 0 0-5h-5a2.5 2.5 0 0 1 0-5H13"/></svg><span class="texte-long">Itinéraire</span>' +
      '<span class="texte-court" aria-hidden="true">Trajet</span>';
    document.querySelector(".recherche-flottante").appendChild(bouton);

    var p = document.createElement("section");
    p.id = "panneau-itineraire"; p.className = "panneau-itineraire"; p.hidden = true;
    p.setAttribute("aria-labelledby", "titre-itineraire");
    p.innerHTML =
      '<div class="fiche-tete"><h2 id="titre-itineraire">Itinéraire à vélo</h2>' +
      '<button type="button" class="bouton-fermer" id="fermer-itineraire" aria-label="Fermer l\'itinéraire">×</button></div>' +
      '<form id="form-itineraire" class="form-itineraire" novalidate>' +
        '<div class="champs-trajet">' +
          '<div class="champ-adresse"><label for="it-depart">Départ</label>' +
            '<input type="text" id="it-depart" placeholder="Adresse ou « Ma position »" autocomplete="off" spellcheck="false">' +
            '<ul id="it-depart-liste" class="suggestions" role="listbox" hidden></ul></div>' +
          '<button type="button" class="bouton-inverser" id="it-inverser" title="Inverser départ et arrivée" aria-label="Inverser départ et arrivée">' +
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3v14M7 3L4 6M7 3l3 3M13 17V3M13 17l-3-3M13 17l3-3"/></svg></button>' +
          '<div class="champ-adresse"><label for="it-arrivee">Arrivée</label>' +
            '<input type="text" id="it-arrivee" placeholder="ex. Gare de Strasbourg" autocomplete="off" spellcheck="false">' +
            '<ul id="it-arrivee-liste" class="suggestions" role="listbox" hidden></ul></div>' +
        "</div>" +
        '<div class="stations-choisies" id="it-stations" hidden></div>' +
        '<fieldset class="choix-mode"><legend class="visuellement-cache">Type de trajet</legend>' +
          Object.keys(MODES).map(function (m) {
            return '<label><input type="radio" name="it-mode" value="' + m + '"' + (m === "sur" ? " checked" : "") + "><span>" + MODES[m].libelle + "</span></label>";
          }).join("") + "</fieldset>" +
        '<details class="options-touristique" id="it-options" hidden><summary>Options</summary>' +
          '<fieldset><legend>Détour accepté</legend>' +
            Object.keys(DETOURS).map(function (d) {
              return '<label><input type="radio" name="it-detour" value="' + d + '"' + (d === "petit" ? " checked" : "") + "> " +
                DETOURS[d].libelle + " (environ +" + Math.round(DETOURS[d].part * 100) + " %)</label>";
            }).join("") + "</fieldset>" +
          '<fieldset><legend>Lieux à visiter</legend>' +
            TYPES_LIEUX.map(function (t) {
              return '<label><input type="checkbox" name="it-type" value="' + t.nom + '" checked> ' + t.libelle + "</label>";
            }).join("") + "</fieldset>" +
        "</details>" +
        '<button type="submit" class="bouton-calculer" id="it-calculer">Calculer</button>' +
        '<p class="erreur-itineraire" id="it-erreur" role="alert" hidden></p>' +
      "</form>" +
      '<div class="resultat-itineraire" id="it-resultat" aria-live="polite" hidden></div>';
    main.appendChild(p);
    CVF.poignee(p);
  }

  function ouvrir() {
    // Adresse ou position choisie sur la page d'accueil : proposée comme départ
    var lieu = CVF.page.lieu && CVF.page.lieu();
    if (!etat.depart && lieu) {
      etat.depart = { lat: lieu.lat, lon: lieu.lon, nom: lieu.ici ? "Ma position" : lieu.nom };
      $("it-depart").value = etat.depart.nom;
    }
    CVF.page.modeItineraire(true);
    $("panneau-itineraire").hidden = false;
    CVF.poignee($("panneau-itineraire"));
    $("bouton-itineraire").setAttribute("aria-expanded", "true");
    if (!etat.depart) $("it-depart").focus(); else if (!etat.arrivee) $("it-arrivee").focus();
  }

  function fermer() {
    $("panneau-itineraire").hidden = true;
    $("bouton-itineraire").setAttribute("aria-expanded", "false");
    effacerTrace();
    etat.resultat = null;
    etat.prise = etat.depot = null; etat.lieuxAjoutes = []; majStations();
    $("it-resultat").hidden = true;
    $("panneau-itineraire").classList.remove("a-resultat", "deplie");
    CVF.page.modeItineraire(false);
    $("bouton-itineraire").focus();
  }

  function effacerTrace() {
    ["couche", "marqueurs", "autour"].forEach(function (k) { if (etat[k]) { carte.removeLayer(etat[k]); etat[k] = null; } });
  }

  function erreur(texte) {
    var el = $("it-erreur");
    el.textContent = texte || "";
    el.hidden = !texte;
  }

  function pointsAPartir(depart) {
    if (depart && depart.maPosition) {
      return positionActuelle().then(function (pos) { return { lat: pos.lat, lon: pos.lon, nom: "Ma position" }; });
    }
    return Promise.resolve(depart);
  }

  function icone(texte, classe) {
    return L.divIcon({ className: "repere-itineraire " + classe, html: "<span>" + echapper(texte) + "</span>",
                       iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
  }

  function dessiner(r) {
    var trajet = r.trajet, etapes = r.etapes;
    effacerTrace();
    // Bande verte large, dessinée SOUS les pistes CyclOSM : quand l'itinéraire emprunte une piste,
    // le trait de la piste reste visible au milieu de la bande (les deux informations restent lisibles).
    if (!carte.getPane("calqueItineraire")) {
      carte.createPane("calqueItineraire");
      carte.getPane("calqueItineraire").style.zIndex = 440;          // pistes CyclOSM : 450
      carte.getPane("calqueItineraire").style.pointerEvents = "none";
    }
    var opts = { pane: "calqueItineraire", interactive: false, lineCap: "round", lineJoin: "round" };
    var traits = [], lignes = [];
    if (trajet) {
      traits.push(L.polyline(trajet.ligne, L.extend({ color: "#0a5a42", weight: 14, opacity: 0.9 }, opts)),
                  L.polyline(trajet.ligne, L.extend({ color: "#bfe6d2", weight: 8, opacity: 1 }, opts)));
      lignes = lignes.concat(trajet.ligne);
    }
    // Parties à pied : pointillés sombres sur un liseré blanc
    (r.pieds || []).forEach(function (p) {
      traits.push(L.polyline(p.trajet.ligne, L.extend({ color: "#ffffff", weight: 8, opacity: 0.9 }, opts)),
                  L.polyline(p.trajet.ligne, L.extend({ color: "#1f2a2e", weight: 5, opacity: 1, dashArray: "0.1 10" }, opts)));
      lignes = lignes.concat(p.trajet.ligne);
    });
    etat.couche = L.layerGroup(traits).addTo(carte);
    var m = [L.marker([r.a.lat, r.a.lon], { icon: icone("A", "repere-depart"), title: "Départ", keyboard: false })];
    if (!r.seulementAPied) m.push(L.marker([r.b.lat, r.b.lon], { icon: icone("B", "repere-arrivee"), title: "Arrivée", keyboard: false }));
    [[r.prise, "Prendre un vélo ici"], [r.depot, "Déposer le vélo ici"]].forEach(function (x) {
      if (!x[0]) return;
      m.push(L.marker([x[0].lat, x[0].lon], { icon: L.divIcon({ className: "repere-itineraire repere-station",
        html: '<span><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="13" r="3.2"/><circle cx="15" cy="13" r="3.2"/>' +
              '<path d="M5 13l3.5-6h4L15 13M8.5 7L10 13h2"/></svg></span>', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -15] }),
        title: x[1] + " : " + x[0].nom, keyboard: false, zIndexOffset: 500 })
        .bindPopup("<strong>" + echapper(x[0].nom) + "</strong><br>" + x[1] + '<div class="actions-station"></div>'));
    });
    etat.marqueurs = L.layerGroup(m).addTo(carte);
    var bornes = L.latLngBounds(lignes);
    var panneau = $("panneau-itineraire").getBoundingClientRect(), zone = $("carte").getBoundingClientRect();
    var telephone = window.matchMedia("(max-width: 700px)").matches;
    var o = telephone
      ? { paddingTopLeft: [30, 70], paddingBottomRight: [30, Math.max(30, zone.bottom - panneau.top + 20)] }
      : { paddingTopLeft: [Math.max(30, panneau.right - zone.left + 20), 30], paddingBottomRight: [60, 30] };
    // Juste après l'ouverture de la page (trajet venu de l'accueil ou d'un lien), la carte peut être en train
    // de zoomer sur la France : la fin de cette animation écraserait notre cadrage, on l'attend donc.
    if (carte._animatingZoom) carte.once("zoomend", function () { carte.fitBounds(bornes, o); });
    else carte.fitBounds(bornes, o);
  }

  var PROFIL_PIED = "hiking-mountain";        // profil piéton de BRouter (environ 5 km/h)

  /* Partie à pied entre deux points (vers ou depuis une station de vélos en libre-service) */
  function marcher(de, vers) {
    if (distance([de.lat, de.lon], [vers.lat, vers.lon]) < 25) return Promise.resolve(null);
    return appelerBRouter([de, vers], PROFIL_PIED).then(function (t) { return { de: de, vers: vers, trajet: t }; });
  }

  /* Partie à vélo, selon le type de trajet choisi */
  function pedaler(a, b, etapesImposees) {
    var mode = etat.mode, profil = MODES[mode].profil;
    if (mode !== "touristique") {
      return appelerBRouter([a, b], profil).then(function (t) { return { trajet: t, etapes: [] }; });
    }
    // Touristique : trajet direct, lieux proches, puis trajet par les étapes retenues
    var cle = [a.lat, a.lon, b.lat, b.lon].join();
    var direct = etat.direct && etat.direct.cle === cle ? Promise.resolve(etat.direct.trajet)
      : appelerBRouter([a, b], profil).then(function (t) { etat.direct = { cle: cle, trajet: t }; return t; });
    return direct.then(function (dt) {
      var choix = etapesImposees
        ? Promise.resolve({ etapes: etapesImposees, candidats: etat.candidats, limite: etat.limite })
        : lieuxProches(dt, etat.types).then(function (r) {
            return { etapes: choisirEtapes(r.lieux, dt, DETOURS[etat.detour].part), candidats: r.lieux, limite: r.limite };
          });
      return choix.then(function (c) {
        // Lieux ajoutés depuis leur fiche : toujours des étapes, placés dans l'ordre du parcours
        var ajoutes = etat.lieuxAjoutes.map(function (l) {
          var pr = projeter([l.lat, l.lon], dt.ligne, dt.cumul);
          return L.extend(l, { ecart: pr.d, le_long: pr.le_long, priorite: -1, ajoute: true });
        });
        var hors = function (l) { return !ajoutes.some(function (x) { return memeLieu(x, l); }); };
        c.etapes = c.etapes.filter(hors).concat(ajoutes).sort(function (x, y) { return x.le_long - y.le_long; });
        c.candidats = ajoutes.concat((c.candidats || []).filter(hors));
        etat.candidats = c.candidats; etat.limite = c.limite;
        if (!c.etapes.length) return { trajet: dt, etapes: [], direct: dt, sansEtape: !etapesImposees };
        return passerPar(a, b, c.etapes, dt, profil, !etapesImposees);
      });
    });
  }

  /* Trajet complet : [à pied jusqu'à la station où l'on prend le vélo] → à vélo → [à pied depuis la station
     où on le dépose]. Sans arrivée mais avec une station choisie : simplement à pied jusqu'à la station. */
  function calculer(etapesImposees) {
    erreur("");
    var depart = etat.depart, arrivee = etat.arrivee;
    var seulementAPied = !!etat.prise && !arrivee && !etat.depot;
    if (!depart || (!arrivee && !seulementAPied)) {
      erreur(!depart && !arrivee ? "Indiquez un départ et une arrivée, choisis dans la liste proposée."
        : !depart ? "Choisissez un départ dans la liste proposée." : "Choisissez une arrivée dans la liste proposée.");
      (!depart ? $("it-depart") : $("it-arrivee")).focus();
      return;
    }
    var n = ++etat.calcul, bouton = $("it-calculer");
    bouton.disabled = true; bouton.textContent = "Calcul en cours…";
    var fin = function () { if (n === etat.calcul) { bouton.disabled = false; bouton.textContent = "Calculer"; } };
    var prise = etat.prise, depot = etat.depot;
    Promise.all([pointsAPartir(depart), arrivee ? pointsAPartir(arrivee) : Promise.resolve(null)]).then(function (pts) {
      var A = pts[0], B = pts[1];
      if (seulementAPied) {
        return marcher(A, prise).then(function (p) {
          if (!p) throw new Error("Vous êtes déjà à cette station.");
          return { a: A, b: prise, trajet: null, etapes: [], pieds: [p], prise: prise, depot: null, seulementAPied: true };
        });
      }
      var a = prise || A, b = depot || B;
      if (distance([a.lat, a.lon], [b.lat, b.lon]) < 30) {
        throw new Error(prise || depot ? "La partie à vélo est trop courte : choisissez une autre station."
          : "Le départ et l'arrivée sont au même endroit.");
      }
      return Promise.all([pedaler(a, b, etapesImposees), prise ? marcher(A, prise) : null, depot ? marcher(depot, B) : null])
        .then(function (res) {
          var r = res[0];
          r.a = A; r.b = B; r.aVelo = a; r.bVelo = b; r.prise = prise; r.depot = depot;
          r.pieds = [res[1], res[2]].filter(Boolean);
          return r;
        });
    }).then(function (r) {
      if (n !== etat.calcul) return;
      etat.resultat = r;
      dessiner(r);
      afficherResultat(r);
      CVF.page.majAdresse();
      chargerAutour(r);
    }).catch(function (e) {
      if (n !== etat.calcul) return;
      erreur(e && e.message ? e.message : "Le calcul de l'itinéraire a échoué.");
    }).then(fin);
  }

  /* Trajet par les étapes ; si le détour dépasse nettement la limite, on retire l'étape la moins remarquable
     (deux fois au plus, pour ne pas multiplier les appels au service) */
  function passerPar(a, b, etapes, direct, profil, controler) {
    var limite = direct.longueur * (1 + DETOURS[etat.detour].part) * 1.1;
    var essai = function (liste, reste) {
      return appelerBRouter([a].concat(liste, [b]), profil).then(function (t) {
        var retirables = liste.filter(function (l) { return !l.ajoute; });   // jamais un lieu ajouté à la main
        if (controler && t.longueur > limite && liste.length > 1 && retirables.length && reste > 0) {
          var pire = retirables.reduce(function (x, y) { return y.priorite > x.priorite || (y.priorite === x.priorite && y.ecart > x.ecart) ? y : x; });
          return essai(liste.filter(function (l) { return l !== pire; }), reste - 1);
        }
        return { trajet: t, etapes: liste, direct: direct };
      });
    };
    return essai(etapes, 2);
  }

  function afficherResultat(r) {
    var t = r.trajet, el = $("it-resultat");
    var pied = (r.pieds || []).reduce(function (s, p) { return { l: s.l + p.trajet.longueur, t: s.t + (p.trajet.temps || 0) }; }, { l: 0, t: 0 });
    var total = (t ? t.longueur : 0) + pied.l, temps = (t ? t.temps || 0 : 0) + pied.t;
    var part = t && t.parType ? Math.round((t.parType.piste + t.parType.bande + t.parType.partagee) / t.totalTypes * 100) : null;
    var html = '<p class="resume-itineraire">' + (r.seulementAPied ? "À pied jusqu'à la station : " : "") +
      "<strong>" + km(total) + "</strong>" +
      (temps ? " · <strong>" + duree(temps) + "</strong>" : "") +
      (part != null ? " · " + part + " %" + (pied.l ? " du trajet à vélo" : "") + " sur aménagements" : "") +
      '<button type="button" class="lien-modifier" id="it-modifier">Modifier le trajet</button></p>';
    if (r.seulementAPied) {
      html += '<p class="note-itineraire">Pour continuer à vélo depuis cette station, choisissez une arrivée puis appuyez sur Calculer.</p>';
    } else if (pied.l) {
      html += '<p class="note-itineraire">dont ' + km(pied.l) + " à pied (" + duree(pied.t) + ")" +
        (r.prise ? " jusqu'à la station « " + echapper(r.prise.nom) + " »" : "") +
        (r.prise && r.depot ? " et" : "") + (r.depot ? " depuis la station « " + echapper(r.depot.nom) + " »" : "") + "</p>";
    }
    if (etat.mode === "touristique" && !r.seulementAPied) {
      if (!r.etapes.length && !r.sansEtape) {
        html += '<p class="note-itineraire">Aucune étape cochée : voici le trajet direct le plus sûr.</p>';
      } else if (r.sansEtape) {
        html += '<p class="note-itineraire">Aucun lieu à visiter trouvé près du trajet' +
          (etat.limite ? " (trajet trop long : seuls les premiers départements traversés ont été examinés)" : "") +
          " : voici le trajet direct le plus sûr.</p>";
      } else {
        var plus = t.longueur - r.direct.longueur, plusT = t.temps && r.direct.temps ? t.temps - r.direct.temps : null;
        html += '<p class="note-itineraire">' + r.etapes.length + (r.etapes.length > 1 ? " étapes" : " étape") +
          (plus > 50 ? " · détour de +" + km(plus) + (plusT > 30 ? ", +" + duree(plusT) : "") : "") + "</p>";
      }
    }
    html += blocEtapes(r);
    html += '<div class="actions-itineraire">' +
      '<button type="button" class="bouton-details" id="it-details" aria-expanded="' + etat.detailOuvert + '" aria-controls="it-detail">' +
        "<span>" + (etat.detailOuvert ? "Moins de détails" : "Plus de détails") + '</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button>' +
      boutonGoogle(r) +
      '<details class="partager"><summary>Partager / Exporter</summary><div class="menu-partager">' +
        '<button type="button" id="it-copier">Copier le lien</button>' +
        '<button type="button" id="it-gpx">Télécharger le GPX</button></div></details>' +
      "</div>" +
      '<div class="detail-itineraire" id="it-detail"' + (etat.detailOuvert ? "" : " hidden") + "></div>";
    el.innerHTML = html;
    el.hidden = false;
    $("panneau-itineraire").classList.add("a-resultat");     // sur téléphone : le formulaire se replie
    CVF.poignee($("panneau-itineraire"));                     // et le panneau réduit se rouvre
    $("it-modifier").addEventListener("click", function () {
      $("panneau-itineraire").classList.remove("a-resultat");
      $("it-depart").focus();
    });
    dessinerDetail(r);
    $("it-details").addEventListener("click", function () {
      etat.detailOuvert = !etat.detailOuvert;
      this.setAttribute("aria-expanded", etat.detailOuvert);
      this.querySelector("span").textContent = etat.detailOuvert ? "Moins de détails" : "Plus de détails";
      $("it-detail").hidden = !etat.detailOuvert;
      $("panneau-itineraire").classList.toggle("deplie", etat.detailOuvert);
    });
    $("panneau-itineraire").classList.toggle("deplie", etat.detailOuvert);
    var boutonEtapes = $("it-calculer-etapes");
    if (boutonEtapes) {
      boutonEtapes.addEventListener("click", function () { etat.etapesManuelles = etapesCochees(); calculer(etat.etapesManuelles); });
      $("it-resultat").querySelectorAll(".liste-etapes input").forEach(function (c) {
        c.addEventListener("change", function () {
          etat.etapesManuelles = etapesCochees();
          etat.lieuxAjoutes = etat.lieuxAjoutes.filter(function (l) { return etat.etapesManuelles.some(function (x) { return memeLieu(x, l); }); });
          boutonEtapes.classList.add("a-refaire");
        });
      });
    }
    $("it-copier").addEventListener("click", copierLien);
    $("it-gpx").addEventListener("click", telechargerGPX);
  }

  /* Mode touristique : les lieux proposés sont visibles tout de suite, avec des cases à cocher.
     On coche ou décoche, puis on appuie sur « Calculer » (ici ou dans le formulaire). */
  function blocEtapes(r) {
    if (etat.mode !== "touristique" || !etat.candidats.length) { etat.proposes = []; return ""; }
    var proposes = r.etapes.slice();
    etat.candidats.slice().sort(function (x, y) { return x.priorite - y.priorite || x.ecart - y.ecart; }).forEach(function (l) {
      if (proposes.length < ETAPES_MAX + 3 && proposes.indexOf(l) < 0 &&
          !proposes.some(function (q) { return q.nom === l.nom && q.lat === l.lat; })) proposes.push(l);
    });
    etat.proposes = proposes;
    return '<fieldset class="choix-etapes"><legend>Vos étapes</legend>' +
      '<p class="aide-etapes">Cochez les lieux que vous voulez visiter, puis appuyez sur <strong>Calculer</strong>.</p>' +
      '<ul class="liste-etapes">' + proposes.map(function (l, i) {
        var garde = r.etapes.indexOf(l) >= 0;
        return '<li><label><input type="checkbox" data-i="' + i + '"' + (garde ? " checked" : "") + "> <span>" +
          (garde ? '<b class="num-etape">' + (r.etapes.indexOf(l) + 1) + "</b> " : "") + echapper(l.nom) +
          '</span> <span class="cat-lieu">' + echapper(l.categorie) + (l.statut ? ", " + echapper(l.statut) : "") +
          " · à " + nombre(Math.round(l.ecart / 10) * 10) + " m du trajet</span></label></li>";
      }).join("") + "</ul>" +
      '<button type="button" class="bouton-calculer" id="it-calculer-etapes">Calculer</button></fieldset>';
  }

  function etapesCochees() {
    var gardes = [];
    document.querySelectorAll("#it-resultat .liste-etapes input:checked").forEach(function (c) {
      gardes.push(etat.proposes[Number(c.getAttribute("data-i"))]);
    });
    return gardes.sort(function (x, y) { return x.le_long - y.le_long; });
  }

  var LIBELLES_TYPES = { piste: "Pistes et voies vertes", bande: "Bandes cyclables", partagee: "Voies partagées (bus, vélorues, double-sens)", aucun: "Sans aménagement" };

  function dessinerDetail(r) {
    var t = r.trajet, html = "";
    if (r.pieds && r.pieds.length) {
      html += '<h3 class="titre-section-ville">À pied</h3><table class="donnees-ville"><tbody>' + r.pieds.map(function (p) {
        return '<tr><th scope="row">' + (p.vers === r.prise ? "Jusqu'à la station « " + echapper(r.prise.nom) + " »"
          : "Depuis la station « " + echapper(r.depot.nom) + " »") + "</th><td>" + km(p.trajet.longueur) +
          (p.trajet.temps ? ", " + duree(p.trajet.temps) : "") + "</td></tr>";
      }).join("") + "</tbody></table>";
    }
    if (t && t.parType) {
      html += '<h3 class="titre-section-ville">Aménagements empruntés</h3><table class="donnees-ville"><tbody>' +
        ["piste", "bande", "partagee", "aucun"].map(function (k) {
          return '<tr><th scope="row">' + LIBELLES_TYPES[k] + "</th><td>" + km(t.parType[k]) + " (" +
            Math.round(t.parType[k] / t.totalTypes * 100) + " %)</td></tr>";
        }).join("") + "</tbody></table>";
    }
    if (t && t.montee != null) html += '<p class="note-ville">Dénivelé positif : ' + nombre(Math.round(t.montee)) + " m.</p>";
    html += '<h3 class="titre-section-ville">Autour du départ et de l\'arrivée</h3><div id="it-autour"><p class="indispo">Chargement…</p></div>';
    html += '<p class="note-ville">Itinéraire calculé par <a href="https://brouter.de" target="_blank" rel="noopener">BRouter</a> ' +
      "(données © les contributeurs d'OpenStreetMap). La durée est une estimation ; vérifiez toujours la signalisation sur place.</p>";
    $("it-detail").innerHTML = html;
    if (etat.autourTexte) $("it-autour").innerHTML = etat.autourTexte;
  }

  /* Vélos en libre-service près du départ et de l'arrivée, stationnement près de l'arrivée */
  function chargerAutour(r) {
    etat.autourTexte = null;
    var dB = r.depot || r.seulementAPied ? null : departementDe(r.b.lat, r.b.lon);   // stationnement : utile seulement si l'on garde le vélo
    Promise.all([
      CVF.fichier("stations.json").catch(function () { return null; }),
      dB ? CVF.fichier("stationnement/" + dB + ".json").catch(function () { return null; }) : Promise.resolve(null)
    ]).then(function (res) {
      if (etat.resultat !== r) return;
      var st = res[0], stat = res[1], marques = [];
      var proches = function (pt) {
        return st ? st.stations.filter(function (s) { return distance([pt.lat, pt.lon], [s[0], s[1]]) <= RAYON_VLS; }) : null;
      };
      var vA = proches(r.a), vB = proches(r.b);
      var parking = null;
      if (stat) {
        var ic = stat.champs.indexOf("capacite");
        parking = stat.points.filter(function (p) { return distance([r.b.lat, r.b.lon], [p[0], p[1]]) <= RAYON_STATIONNEMENT; });
        parking.forEach(function (p) {
          marques.push(L.circleMarker([p[0], p[1]], { pane: "calquePoints", radius: 4, color: "#1f2a2e", weight: 1.5, fillColor: "#ffffff", fillOpacity: 1 })
            .bindPopup("Stationnement vélo" + (ic >= 0 && p[ic] != null ? " : " + p[ic] + " place" + (p[ic] > 1 ? "s" : "") : "")));
        });
        var places = ic >= 0 ? parking.reduce(function (s, p) { return s + (Number(p[ic]) || 0); }, 0) : null;
      }
      (vA || []).concat(vB || []).forEach(function (s) {
        marques.push(L.circleMarker([s[0], s[1]], { pane: "calquePoints", radius: 5, color: "#ffffff", weight: 1.5, fillColor: "#0e7c5a", fillOpacity: 1 })
          .bindPopup("<strong>" + echapper(s[2] || "Station") + "</strong><br>" +
            (s[3] == null ? "disponibilité inconnue" : s[3] + (s[3] > 1 ? " vélos disponibles" : " vélo disponible")) +
            '<div class="actions-station"></div>'));
      });
      if (etat.autour) carte.removeLayer(etat.autour);
      etat.autour = L.layerGroup(marques).addTo(carte);
      var indispo = '<span class="indispo">indisponible</span>';
      etat.autourTexte = '<table class="donnees-ville"><tbody>' +
        '<tr><th scope="row">Stations de vélos en libre-service à moins de ' + RAYON_VLS + " m du départ</th><td>" + (vA ? vA.length : indispo) + "</td></tr>" +
        '<tr><th scope="row">… de l\'arrivée</th><td>' + (vB ? vB.length : indispo) + "</td></tr>" +
        '<tr><th scope="row">Stationnements vélo à moins de ' + RAYON_STATIONNEMENT + " m de l'arrivée</th><td>" +
          (parking ? parking.length + (places ? " (" + nombre(places) + " places connues)" : "") : indispo) + "</td></tr>" +
        "</tbody></table>";
      var cible = $("it-autour");
      if (cible) cible.innerHTML = etat.autourTexte;
    });
  }

  // ---------------------------------------------------------------- stations de vélos en libre-service

  /* Rappel des stations choisies dans le panneau, avec une croix pour ne plus y passer */
  function majStations() {
    var el = $("it-stations");
    if (!el) return;
    var lignes = [[etat.prise, "prise", "Vélo pris à"], [etat.depot, "depot", "Vélo déposé à"]].filter(function (x) { return x[0]; });
    el.hidden = !lignes.length && !etat.lieuxAjoutes.length;
    el.innerHTML = etat.lieuxAjoutes.map(function (l, i) {
      return '<span class="station-choisie lieu-ajoute"><b class="num-etape">+</b>Étape « ' + echapper(l.nom) + " »" +
        '<button type="button" data-lieu="' + i + '" aria-label="Retirer l\'étape ' + echapper(l.nom) + '">×</button></span>';
    }).join("") + lignes.map(function (x) {
      return '<span class="station-choisie"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="13" r="3.2"/><circle cx="15" cy="13" r="3.2"/>' +
        '<path d="M5 13l3.5-6h4L15 13M8.5 7L10 13h2"/></svg>' + x[2] + " « " + echapper(x[0].nom) + " »" +
        '<button type="button" data-station="' + x[1] + '" aria-label="Ne plus passer par la station ' + echapper(x[0].nom) + '">×</button></span>';
    }).join("");
    el.querySelectorAll("button[data-lieu]").forEach(function (b) {
      b.addEventListener("click", function () { retirerLieu(etat.lieuxAjoutes[Number(b.getAttribute("data-lieu"))]); });
    });
    el.querySelectorAll("button[data-station]").forEach(function (b) {
      b.addEventListener("click", function () {
        etat[b.getAttribute("data-station")] = null;
        etat.etapesManuelles = null; etat.direct = null;
        majStations();
        if (etat.resultat) calculer();
      });
    });
  }

  function memeLieu(a, b) { return !!a && !!b && Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5; }

  /* Fiche d'un lieu à visiter : « Ajouter à mon itinéraire » (passe en mode touristique) ou « Retirer » */
  carte.on("popupopen", function (e) {
    var c = e.popup.getContent();
    if (typeof c === "function") c = c(e.popup._source);
    if (typeof c !== "string" || c.indexOf('<div class="actions-lieu"') < 0) return;
    var ll = e.popup.getLatLng(), lieu = { lat: cinq(ll.lat), lon: cinq(ll.lng) };
    var deja = etat.lieuxAjoutes.some(function (l) { return memeLieu(l, lieu); }) ||
      (etat.resultat && (etat.resultat.etapes || []).some(function (l) { return memeLieu(l, lieu); }));
    var b = '<button type="button" data-lieu-action="' + (deja ? "retirer" : "ajouter") + '" data-lat="' + lieu.lat + '" data-lon="' + lieu.lon + '">' +
      (deja ? "Retirer de mon itinéraire" : "Ajouter à mon itinéraire") + "</button>";
    e.popup.setContent(c.replace(/(<div class="actions-lieu"[^>]*>)[\s\S]*$/, "$1" + b + "</div>"));
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".actions-lieu button[data-lieu-action]");
    if (!b) return;
    var fiche = b.closest(".leaflet-popup-content"), zone = b.parentNode;
    var lieu = { lat: Number(b.getAttribute("data-lat")), lon: Number(b.getAttribute("data-lon")),
                 nom: fiche.querySelector("strong") ? fiche.querySelector("strong").textContent.trim() : "Lieu",
                 categorie: zone.getAttribute("data-categorie") || "", statut: zone.getAttribute("data-statut") || "" };
    carte.closePopup();
    if (b.getAttribute("data-lieu-action") === "retirer") retirerLieu(lieu); else ajouterLieu(lieu);
  }, true);

  function passerEnTouristique() {
    var avant = etat.mode;
    etat.mode = "touristique";
    document.querySelector('input[name="it-mode"][value="touristique"]').checked = true;
    $("it-options").hidden = false;
    return avant;
  }

  function ajouterLieu(lieu) {
    if (!etat.lieuxAjoutes.some(function (l) { return memeLieu(l, lieu); })) etat.lieuxAjoutes.push(lieu);
    var avant = passerEnTouristique();
    majStations();
    if ($("panneau-itineraire").hidden) ouvrir();
    var r = etat.resultat;
    if (r && !r.seulementAPied) {
      // Déjà en touristique : on garde les étapes en cours et on ajoute ce lieu ; sinon, étapes choisies
      // automatiquement autour du trajet, plus ce lieu
      calculer(avant === "touristique" ? (etat.etapesManuelles || r.etapes).slice() : undefined);
      return;
    }
    erreur(etat.depart && etat.arrivee ? "" : "Lieu ajouté comme étape : indiquez un départ et une arrivée, puis appuyez sur Calculer.");
    $("panneau-itineraire").classList.remove("a-resultat");
    if (etat.depart && etat.arrivee) calculer(); else (etat.depart ? $("it-arrivee") : $("it-depart")).focus();
  }

  function retirerLieu(lieu) {
    etat.lieuxAjoutes = etat.lieuxAjoutes.filter(function (l) { return !memeLieu(l, lieu); });
    if (etat.etapesManuelles) etat.etapesManuelles = etat.etapesManuelles.filter(function (l) { return !memeLieu(l, lieu); });
    majStations();
    var r = etat.resultat;
    if (r && !r.seulementAPied && etat.mode === "touristique") {
      calculer((etat.etapesManuelles || r.etapes).filter(function (l) { return !memeLieu(l, lieu); }));
    }
  }

  function memeStation(x, st) { return !!x && Math.abs(x.lat - st.lat) < 1e-5 && Math.abs(x.lon - st.lon) < 1e-5; }

  /* Boutons dans la fiche d'une station : « Itinéraire jusqu'ici » (à pied, depuis votre position),
     ou, quand un itinéraire est affiché, « Prendre un vélo ici » / « Déposer le vélo ici » :
     le départ et l'arrivée restent les mêmes, seule une partie à pied s'ajoute. */
  carte.on("popupopen", function (e) {
    var contenu = e.popup.getContent();
    if (typeof contenu !== "string" || contenu.indexOf('<div class="actions-station">') < 0) return;
    var ll = e.popup.getLatLng(), m = /<strong>([\s\S]*?)<\/strong>/.exec(contenu);
    var st = { lat: cinq(ll.lat), lon: cinq(ll.lng), nom: m ? m[1] : "Station" };     // nom déjà échappé dans la fiche
    var itineraire = etat.resultat && !$("panneau-itineraire").hidden && !etat.resultat.seulementAPied;
    var bouton = function (action, texte) {
      return '<button type="button" data-action="' + action + '" data-lat="' + st.lat + '" data-lon="' + st.lon + '">' + texte + "</button>";
    };
    var boutons = (memeStation(etat.prise, st) || memeStation(etat.depot, st) ? bouton("retirer", "Ne plus passer par cette station")
      : itineraire ? bouton("prise", "Prendre un vélo ici") + bouton("depot", "Déposer le vélo ici") : "") +
      bouton("aller", "Itinéraire jusqu'ici (à pied)");
    // Le contenu de la fiche est réécrit (et non complété après coup) : la carte peut le redessiner à tout moment
    e.popup.setContent(contenu.replace(/<div class="actions-station">[\s\S]*$/, '<div class="actions-station">' + boutons + "</div>"));
  });
  // Clics sur ces boutons (écoutés en amont : les fiches de la carte bloquent la propagation des clics)
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".actions-station button[data-action]");
    if (!b) return;
    var popup = b.closest(".leaflet-popup-content");
    var nom = popup && popup.querySelector("strong") ? popup.querySelector("strong").textContent.trim() : "Station";
    var st = { lat: Number(b.getAttribute("data-lat")), lon: Number(b.getAttribute("data-lon")), nom: nom };
    carte.closePopup();
    actionStation(b.getAttribute("data-action"), st);
  }, true);

  function actionStation(action, st) {
    etat.etapesManuelles = null; etat.direct = null;
    if (action === "retirer") {
      if (memeStation(etat.prise, st)) etat.prise = null;
      if (memeStation(etat.depot, st)) etat.depot = null;
      majStations();
      if (etat.resultat) calculer();
      return;
    }
    if (action === "prise" || action === "depot") {
      etat[action] = st;
      var autre = action === "prise" ? "depot" : "prise";
      if (memeStation(etat[autre], st)) etat[autre] = null;
      majStations();
      calculer();
      return;
    }
    // « Itinéraire jusqu'ici » : trajet à pied jusqu'à la station, depuis votre position si elle est disponible,
    // sinon depuis le départ déjà saisi (ou on vous le demande). L'arrivée précédente est effacée : vous
    // pourrez en choisir une autre ensuite pour continuer à vélo.
    etat.prise = st; etat.depot = null;
    etat.arrivee = null; $("it-arrivee").value = "";
    majStations();
    if ($("panneau-itineraire").hidden) ouvrir();
    positionActuelle().then(function (pos) {
      etat.depart = { lat: pos.lat, lon: pos.lon, nom: "Ma position" };
      $("it-depart").value = "Ma position";
      calculer();
    }).catch(function () {
      if (etat.depart && !etat.depart.maPosition) { calculer(); return; }
      erreur("Votre position n'est pas disponible : choisissez un point de départ, puis appuyez sur Calculer.");
      $("panneau-itineraire").classList.remove("a-resultat");
      $("it-depart").focus();
    });
  }

  // ---------------------------------------------------------------- partager, exporter

  function enCoord(p) { return cinq(p.lat) + "," + cinq(p.lon); }

  /* Paramètres d'adresse de l'itinéraire affiché (ajoutés par accueil.js à l'adresse de la page) */
  CVF.page.adresseItineraire = function () {
    var r = etat.resultat;
    if (!r || $("panneau-itineraire").hidden) return "";
    var q = new URLSearchParams();
    q.set("de", enCoord(r.a));
    if (!r.seulementAPied) q.set("a", enCoord(r.b));
    q.set("mode", etat.mode);
    if (r.a.nom && r.a.nom !== "Ma position") q.set("dn", r.a.nom);
    if (!r.seulementAPied && r.b.nom && r.b.nom !== "Ma position") q.set("an", r.b.nom);
    if (r.prise) { q.set("prise", enCoord(r.prise)); q.set("pn", r.prise.nom); }
    if (r.depot) { q.set("depot", enCoord(r.depot)); q.set("qn", r.depot.nom); }
    if (etat.mode === "touristique") q.set("detour", etat.detour);
    return q.toString().replace(/%2C/g, ",");
  };

  /* Même trajet dans Google Maps. Google n'accepte qu'un mode de déplacement par lien : avec des stations
     de vélos en libre-service, on propose donc un lien par partie (à pied, à vélo, à pied). */
  function liensGoogleMaps(r) {
    var url = function (mode, de, vers, etapes) {
      var q = "api=1&travelmode=" + mode + "&origin=" + enCoord(de) + "&destination=" + enCoord(vers);
      if (etapes && etapes.length) q += "&waypoints=" + etapes.map(enCoord).join("%7C");
      return "https://www.google.com/maps/dir/?" + q;
    };
    if (r.seulementAPied) return [{ texte: "À pied jusqu'à la station", url: url("walking", r.a, r.b) }];
    var liens = [];
    if (r.prise) liens.push({ texte: "À pied jusqu'à la station « " + r.prise.nom + " »", url: url("walking", r.a, r.prise) });
    liens.push({ texte: r.prise || r.depot ? "À vélo" + (r.prise ? " depuis « " + r.prise.nom + " »" : "") + (r.depot ? " jusqu'à « " + r.depot.nom + " »" : "") : "À vélo",
                 url: url("bicycling", r.aVelo || r.a, r.bVelo || r.b, r.etapes) });
    if (r.depot) liens.push({ texte: "À pied depuis la station « " + r.depot.nom + " »", url: url("walking", r.depot, r.b) });
    return liens;
  }

  function boutonGoogle(r) {
    var liens = liensGoogleMaps(r);
    var fleche = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4H4v12h12v-4M11 3h6v6M17 3l-8 8"/></svg>';
    if (liens.length === 1) {
      return '<a class="bouton-google" id="it-google" href="' + echapper(liens[0].url) + '" target="_blank" rel="noopener" ' +
        'title="Google Maps recalcule son propre trajet, en passant par les mêmes étapes">Google Maps' + fleche +
        '<span class="visuellement-cache"> (ouvre le trajet dans un nouvel onglet)</span></a>';
    }
    return '<details class="partager" id="it-google"><summary>Google Maps' + fleche + "</summary>" +
      '<div class="menu-partager"><p class="note-google">Google Maps ouvre une partie à la fois :</p>' +
      liens.map(function (l) { return '<a href="' + echapper(l.url) + '" target="_blank" rel="noopener">' + echapper(l.texte) + "</a>"; }).join("") +
      "</div></details>";
  }

  function copierLien() {
    var url = location.href, bouton = $("it-copier");
    var ok = function () { bouton.textContent = "Lien copié"; setTimeout(function () { bouton.textContent = "Copier le lien"; }, 2500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, function () { window.prompt("Lien de l'itinéraire :", url); });
    else window.prompt("Lien de l'itinéraire :", url);
  }

  function xml(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  /* Lignes du trajet dans l'ordre : à pied, à vélo, à pied */
  function parties(r) {
    var l = [];
    (r.pieds || []).forEach(function (p) { if (p.vers === r.prise) l.push(p.trajet.ligne); });
    if (r.trajet) l.push(r.trajet.ligne);
    (r.pieds || []).forEach(function (p) { if (p.de === r.depot) l.push(p.trajet.ligne); });
    return l;
  }

  function telechargerGPX() {
    var r = etat.resultat;
    if (!r) return;
    var nom = (r.seulementAPied ? "Itinéraire à pied" : "Itinéraire vélo") + (r.a.nom ? " — " + r.a.nom : "") + (r.b.nom ? " → " + r.b.nom : "");
    var gpx = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Carte Vélo France" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      "<metadata><name>" + xml(nom) + "</name></metadata>\n" +
      r.etapes.map(function (l, i) { return '<wpt lat="' + l.lat + '" lon="' + l.lon + '"><name>' + xml((i + 1) + ". " + l.nom) + "</name></wpt>\n"; }).join("") +
      "<trk><name>" + xml(nom) + "</name>\n" + parties(r).map(function (ligne) {
        return "<trkseg>\n" + ligne.map(function (p) { return '<trkpt lat="' + p[0] + '" lon="' + p[1] + '"/>'; }).join("\n") + "\n</trkseg>";
      }).join("\n") + "\n</trk>\n</gpx>\n";
    var lien = document.createElement("a");
    lien.href = URL.createObjectURL(new Blob([gpx], { type: "application/gpx+xml" }));
    lien.download = "itineraire-velo.gpx";
    document.body.appendChild(lien);
    lien.click();
    setTimeout(function () { URL.revokeObjectURL(lien.href); lien.remove(); }, 1000);
  }

  // ---------------------------------------------------------------- branchements

  construirePanneau();
  $("bouton-itineraire").addEventListener("click", function () {
    if ($("panneau-itineraire").hidden) ouvrir(); else fermer();
  });
  $("fermer-itineraire").addEventListener("click", fermer);
  // Nouveau départ ou nouvelle arrivée : les stations choisies (prise, dépôt du vélo) ne valent plus
  function oublierStations() {
    if (!etat.prise && !etat.depot) return;
    etat.prise = etat.depot = null;
    majStations();
  }
  champAdresse($("it-depart"), $("it-depart-liste"), true, function (v) { etat.depart = v; oublierStations(); });
  champAdresse($("it-arrivee"), $("it-arrivee-liste"), true, function (v) {
    etat.arrivee = v;
    // Exception : après « Itinéraire jusqu'ici (à pied) », choisir une arrivée sert justement à continuer
    // à vélo depuis cette station : on la garde.
    if (!(etat.resultat && etat.resultat.seulementAPied)) oublierStations();
  });
  $("it-inverser").addEventListener("click", function () {
    var d = etat.depart, vd = $("it-depart").value;
    etat.depart = etat.arrivee; $("it-depart").value = $("it-arrivee").value;
    etat.arrivee = d; $("it-arrivee").value = vd;
    etat.direct = null; etat.etapesManuelles = null;
    oublierStations();
  });
  document.querySelectorAll('input[name="it-mode"]').forEach(function (r) {
    r.addEventListener("change", function () { etat.mode = r.value; $("it-options").hidden = r.value !== "touristique"; });
  });
  document.querySelectorAll('input[name="it-detour"]').forEach(function (r) {
    r.addEventListener("change", function () { etat.detour = r.value; });
  });
  document.querySelectorAll('input[name="it-type"]').forEach(function (c) {
    c.addEventListener("change", function () {
      etat.types = Array.prototype.filter.call(document.querySelectorAll('input[name="it-type"]'), function (x) { return x.checked; })
        .map(function (x) { return x.value; });
    });
  });
  $("form-itineraire").addEventListener("submit", function (e) {
    e.preventDefault();
    calculer(etat.mode === "touristique" && etat.etapesManuelles ? etat.etapesManuelles : undefined);
  });
  // Nouveau départ, arrivée, type de trajet ou réglage : les étapes seront choisies à nouveau
  ["it-depart", "it-arrivee"].forEach(function (id) { $(id).addEventListener("input", function () { etat.etapesManuelles = null; }); });
  document.querySelectorAll('input[name="it-mode"], input[name="it-detour"], input[name="it-type"]').forEach(function (x) {
    x.addEventListener("change", function () { etat.etapesManuelles = null; });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("panneau-itineraire").hidden && !e.target.closest(".champ-adresse")) fermer();
  });

  // Itinéraire partagé : ?de=lat,lon&a=lat,lon&mode=…&dn=…&an=…&detour=…
  (function () {
    var q = new URLSearchParams(location.search);
    var lire = function (t, nom) {
      var m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(t || "");
      return m ? { lat: Number(m[1]), lon: Number(m[2]), nom: nom || null } : null;
    };
    var a = lire(q.get("de"), q.get("dn")), b = lire(q.get("a"), q.get("an"));
    var prise = lire(q.get("prise"), q.get("pn") || "Station"), depot = lire(q.get("depot"), q.get("qn") || "Station");
    if (!a || (!b && !prise)) return;
    etat.depart = a; etat.arrivee = b; etat.prise = prise; etat.depot = depot;
    $("it-depart").value = a.nom || "Point de départ";
    if (b) $("it-arrivee").value = b.nom || "Point d'arrivée";
    majStations();
    if (MODES[q.get("mode")]) {
      etat.mode = q.get("mode");
      document.querySelector('input[name="it-mode"][value="' + etat.mode + '"]').checked = true;
      $("it-options").hidden = etat.mode !== "touristique";
    }
    if (DETOURS[q.get("detour")]) {
      etat.detour = q.get("detour");
      document.querySelector('input[name="it-detour"][value="' + etat.detour + '"]').checked = true;
    }
    // Les contours des départements servent au mode touristique : on attend leur chargement
    (CVF.page.pret || Promise.resolve()).then(function () { ouvrir(); calculer(); });
  })();
})();
