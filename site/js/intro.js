/* Carte Vélo France — page d'accueil : choix d'une ville, d'un département, d'une adresse précise
   ou de sa position, et des calques, puis ouverture de la carte :
     carte.html?ville=…|dep=…&calques=…
     carte.html?ville=…&lieu=lat,lon&ln=adresse     (adresse : repère sur la carte)
     carte.html?ici=lat,lon                          (position actuelle : repère « Vous êtes ici »)
   La position n'est demandée qu'au clic sur « Ma position » ; elle ne quitte pas l'appareil. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var choix = null;              // { ville: code }, { dep: code }, { adresse: {…} } ou { ici: {lat, lon} }
  var departements = [];         // [{ code, nom }] : chargés au premier usage de la recherche

  // Liste des départements (pour les proposer dans la recherche), chargée une seule fois
  var promesseDeps = null;
  function chargerDepartements() {
    if (!promesseDeps) {
      promesseDeps = fetch("data/departements.geojson").then(function (r) {
        if (!r.ok) throw new Error("geo");
        return r.json();
      }).then(function (g) {
        departements = g.features.map(function (f) { return { code: f.properties.code, nom: f.properties.nom }; });
      }).catch(function () { promesseDeps = null; });
    }
    return promesseDeps;
  }

  var champ = $("recherche-ville"), aide = $("aide-choix");
  champ.addEventListener("focus", chargerDepartements);
  RechercheVille.attacher(champ, $("suggestions-ville"), function (v) {
    choix = v.type === "departement" ? { dep: v.code } : v.type === "adresse" ? { adresse: v } : { ville: v.entiere || v.code };
    aide.hidden = true;
  }, { departements: function () { return departements; }, adresses: true });

  // « Ma position » : position du navigateur (avec son accord)
  var boutonPosition = $("ma-position");
  boutonPosition.addEventListener("click", function () {
    aide.hidden = true;
    if (!navigator.geolocation) { montrerAide("Votre navigateur ne permet pas la localisation."); return; }
    boutonPosition.disabled = true;
    boutonPosition.querySelector("span").textContent = "Localisation…";
    navigator.geolocation.getCurrentPosition(function (p) {
      choix = { ici: { lat: p.coords.latitude, lon: p.coords.longitude } };
      champ.value = "Ma position";
      boutonPosition.disabled = false;
      boutonPosition.querySelector("span").textContent = "Ma position";
      boutonPosition.classList.add("actif");
    }, function (e) {
      boutonPosition.disabled = false;
      boutonPosition.querySelector("span").textContent = "Ma position";
      montrerAide(e && e.code === 1
        ? "Localisation refusée : autorisez-la dans les réglages du navigateur, ou tapez une adresse."
        : "Position introuvable pour le moment : tapez plutôt une adresse.");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
  function montrerAide(t) { aide.textContent = t; aide.hidden = false; }
  // Texte modifié après un choix : le choix ne vaut plus
  champ.addEventListener("input", function () { choix = null; aide.hidden = true; boutonPosition.classList.remove("actif"); });

  // ---------------------------------------------------------------- trajet à vélo

  var trajet = { depart: null, arrivee: null };
  var usage = function () { return document.querySelector('input[name="usage"]:checked').value; };
  document.querySelectorAll('input[name="usage"]').forEach(function (r) {
    r.addEventListener("change", function () {
      var t = usage() === "trajet";
      $("bloc-explorer").hidden = t;
      $("bloc-trajet").hidden = !t;
      $("guide-choix").textContent = t
        ? "Indiquez votre départ et votre arrivée, choisissez le type de trajet"
        : "Choisissez votre ville, une adresse ou votre position, et sélectionnez les paramètres qui vous intéressent";
      $("texte-bouton").textContent = t ? "Voir le trajet" : "Voir la carte";
      aide.hidden = true; $("aide-trajet").hidden = true;
    });
  });
  if (window.CVF && CVF.champAdresse) {
    var erreurAdresses = function () { aideTrajet("La recherche d'adresses ne répond pas pour le moment."); };
    CVF.champAdresse($("trajet-depart"), $("trajet-depart-liste"), true, function (v) { trajet.depart = v; }, erreurAdresses);
    CVF.champAdresse($("trajet-arrivee"), $("trajet-arrivee-liste"), true, function (v) { trajet.arrivee = v; }, erreurAdresses);
  }
  function aideTrajet(t) { $("aide-trajet").textContent = t; $("aide-trajet").hidden = !t; }

  /* « Ma position » comme départ ou arrivée : demandée seulement à l'envoi du formulaire */
  function enPoint(v) {
    if (!v.maPosition) return Promise.resolve(v);
    return new Promise(function (ok, ko) {
      if (!navigator.geolocation) { ko(new Error("Votre navigateur ne permet pas la localisation.")); return; }
      navigator.geolocation.getCurrentPosition(function (p) {
        ok({ lat: p.coords.latitude, lon: p.coords.longitude, nom: "Ma position" });
      }, function (e) {
        ko(new Error(e && e.code === 1 ? "Localisation refusée : autorisez-la, ou tapez une adresse." : "Position introuvable : tapez plutôt une adresse."));
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
  }

  function envoyerTrajet() {
    if (!trajet.depart || !trajet.arrivee) {
      aideTrajet(!trajet.depart && !trajet.arrivee ? "Indiquez un départ et une arrivée, choisis dans la liste proposée."
        : !trajet.depart ? "Choisissez un départ dans la liste proposée." : "Choisissez une arrivée dans la liste proposée.");
      (trajet.depart ? $("trajet-arrivee") : $("trajet-depart")).focus();
      return;
    }
    aideTrajet("");
    var cinq = function (x) { return Math.round(x * 1e5) / 1e5; };
    Promise.all([enPoint(trajet.depart), enPoint(trajet.arrivee)]).then(function (pts) {
      var q = new URLSearchParams();
      q.set("de", cinq(pts[0].lat) + "," + cinq(pts[0].lon));
      q.set("a", cinq(pts[1].lat) + "," + cinq(pts[1].lon));
      q.set("mode", document.querySelector('input[name="type-trajet"]:checked').value);
      if (pts[0].nom) q.set("dn", pts[0].nom);
      if (pts[1].nom) q.set("an", pts[1].nom);
      var calques = Array.prototype.map.call(document.querySelectorAll('input[name="calque"]:checked'), function (c) { return c.value; });
      if (calques.length) q.set("calques", calques.join(","));
      location.href = "carte.html?" + q.toString().replace(/%2C/g, ",");
    }).catch(function (e) { aideTrajet(e.message); });
  }

  $("choix-carte").addEventListener("submit", function (e) {
    e.preventDefault();
    if (usage() === "trajet") { envoyerTrajet(); return; }
    // Une ville (ou un département) est obligatoire, choisie dans la liste proposée
    if (!choix) {
      aide.textContent = champ.value.trim()
        ? "Choisissez une ville, un département ou une adresse dans la liste proposée."
        : "Indiquez d'abord une ville, une adresse, ou utilisez votre position.";
      aide.hidden = false;
      champ.focus();
      return;
    }
    var q = new URLSearchParams();
    var cinq = function (x) { return Math.round(x * 1e5) / 1e5; };
    if (choix.ville) q.set("ville", choix.ville);
    if (choix.dep) q.set("dep", choix.dep);
    if (choix.ici) q.set("ici", cinq(choix.ici.lat) + "," + cinq(choix.ici.lon));
    var calques = Array.prototype.map.call(document.querySelectorAll('input[name="calque"]:checked'),
      function (c) { return c.value; });
    var aller = function () {
      if (calques.length) q.set("calques", calques.join(","));
      location.href = "carte.html?" + q.toString().replace(/%2C/g, ",");
    };
    if (!choix.adresse) { aller(); return; }
    // Adresse : repère sur la carte, et fiche de sa commune (arrondissement de Paris, Lyon, Marseille :
    // fiche de la commune entière)
    var a = choix.adresse;
    q.set("lieu", cinq(a.lat) + "," + cinq(a.lon));
    q.set("ln", a.nom);
    (a.citycode ? RechercheVille.trouver(a.citycode).catch(function () { return null; }) : Promise.resolve(null)).then(function (v) {
      if (v) q.set("ville", v.entiere || v.code);
      aller();
    });
  });
})();
