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

  $("choix-carte").addEventListener("submit", function (e) {
    e.preventDefault();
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
