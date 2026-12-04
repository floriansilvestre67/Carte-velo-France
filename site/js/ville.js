/* Carte Vélo France — recherche de ville (et de département sur la carte), commune à la carte et aux statistiques.

   Utilisation :
     var r = RechercheVille.attacher(champ, liste, function (ville) { ... });
     // option : proposer aussi les départements (nom ou numéro) ; le choix a alors type « departement »
     RechercheVille.attacher(champ, liste, surChoix, { departements: function () { return [{ code, nom }, …]; } });
     // option : proposer aussi des adresses précises (Base Adresse Nationale, via la Géoplateforme de l'IGN),
     // après les communes ; le choix a alors type « adresse » : { nom, lat, lon, citycode }
     RechercheVille.attacher(champ, liste, surChoix, { adresses: true });
     r.afficher("Clermont-Ferrand");        // texte affiché dans le champ
     RechercheVille.trouver("63113").then(function (ville) { ... });

   ville = { code, nom, codesPostaux, population, entiere }
     - entiere : code de la commune entière pour un arrondissement de Paris, Lyon ou Marseille
       (vide pour une commune). L'adresse utilise alors ?ville=<entiere>&arr=<code>.

   Liste précalculée : data/communes-index.json (chargée au premier usage).
*/
(function () {
  "use strict";

  var promesseIndex = null;

  function index() {
    if (!promesseIndex) {
      promesseIndex = fetch("data/communes-index.json").then(function (r) {
        if (!r.ok) throw new Error("index " + r.status);
        return r.json();
      }).then(function (d) {
        return d.communes.map(function (l) {
          return { code: l[0], nom: l[1], codesPostaux: l[2], population: l[3], entiere: l[4] || "",
                   cle: normaliser(l[1]) };
        });
      });
      promesseIndex.catch(function () { promesseIndex = null; });
    }
    return promesseIndex;
  }

  /* « Saint-Étienne » -> « saint etienne » ; « St Etienne » -> « saint etienne » */
  function normaliser(t) {
    return String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/[-'’_.,]/g, " ").replace(/\bste\b/g, "sainte").replace(/\bst\b/g, "saint")
      .replace(/\s+/g, " ").trim();
  }

  function rechercher(liste, texte, max) {
    var q = normaliser(texte);
    if (!q) return [];
    var res = [];
    if (/^\d{2,5}$/.test(q)) {
      // Code postal (ou début), ou code INSEE exact
      liste.forEach(function (v) {
        if (v.code === q || v.codesPostaux.split(" ").some(function (cp) { return cp.indexOf(q) === 0; })) res.push(v);
      });
    } else {
      var debut = [], mot = [], dedans = [];
      liste.forEach(function (v) {
        if (v.cle.indexOf(q) === 0) debut.push(v);
        else if (v.cle.indexOf(" " + q) >= 0) mot.push(v);
        else if (q.length >= 3 && v.cle.indexOf(q) >= 0) dedans.push(v);
      });
      res = debut.concat(mot, dedans);   // l'index est déjà trié par population décroissante
    }
    return res.slice(0, max || 8);
  }

  /* Le texte ressemble-t-il à une adresse (« 12 rue… », « place Bellecour Lyon ») plutôt qu'à un nom de ville ? */
  function ressembleAdresse(texte) {
    var t = String(texte).trim();
    if (t.length < 5 || /^\d{2,5}$/.test(t)) return false;
    return /\d/.test(t) || t.split(/\s+/).length >= 2;
  }

  /* Adresses précises (rues, numéros, lieux-dits) ; les communes sont déjà proposées par l'index */
  function chercherAdresses(texte) {
    return fetch("https://data.geopf.fr/geocodage/search?limit=5&autocomplete=1&q=" + encodeURIComponent(texte))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        return (j.features || []).filter(function (f) { return f.properties.type !== "municipality"; }).slice(0, 4)
          .map(function (f) {
            return { type: "adresse", nom: f.properties.label, citycode: f.properties.citycode,
                     lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
          });
      })
      .catch(function () { return []; });
  }

  function trouver(code) {
    return index().then(function (liste) {
      return liste.find(function (v) { return v.code === code; }) || null;
    });
  }

  /* Départements dont le nom ou le numéro correspond au texte (« 63 », « 2a », « puy de dome »…) */
  function rechercherDepartements(deps, texte, max) {
    var q = normaliser(texte);
    if (!q) return [];
    var debut = [], mot = [];
    deps.forEach(function (d) {
      var nom = normaliser(d.nom), code = d.code.toLowerCase();
      if (q === code || nom.indexOf(q) === 0) debut.push(d);
      else if (q.length >= 3 && nom.indexOf(" " + q) >= 0) mot.push(d);
    });
    return debut.concat(mot).slice(0, max || 3).map(function (d) {
      return { type: "departement", code: d.code, nom: d.nom };
    });
  }

  function attacher(champ, liste, surChoix, options) {
    options = options || {};
    var resultats = [], actif = -1, idListe = liste.id, minuterieAdresse = null;
    champ.setAttribute("role", "combobox");
    champ.setAttribute("aria-autocomplete", "list");
    champ.setAttribute("aria-expanded", "false");
    champ.setAttribute("aria-controls", idListe);
    champ.setAttribute("autocomplete", "off");
    liste.setAttribute("role", "listbox");
    liste.hidden = true;

    function fermer() {
      liste.hidden = true; actif = -1;
      champ.setAttribute("aria-expanded", "false");
      champ.removeAttribute("aria-activedescendant");
    }

    function dessiner() {
      liste.innerHTML = "";
      if (!resultats.length) {
        var vide = document.createElement("li");
        vide.className = "aucun"; vide.setAttribute("role", "option"); vide.setAttribute("aria-disabled", "true");
        vide.textContent = options.adresses ? "Aucune ville, aucun département ni aucune adresse ne correspond."
          : options.departements ? "Aucun département ni aucune commune ne correspond." : "Aucune commune ne correspond.";
        liste.appendChild(vide);
      }
      resultats.forEach(function (v, i) {
        var li = document.createElement("li");
        li.id = idListe + "-" + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", i === actif ? "true" : "false");
        var nom = document.createElement("span"); nom.className = "nom"; nom.textContent = v.nom;
        var info = document.createElement("span"); info.className = "info";
        if (v.type === "position") li.className = "sugg-ma-position";
        info.textContent = v.type === "departement" ? "Département " + v.code
          : v.type === "adresse" ? "Adresse"
          : v.type === "position" ? "Votre position actuelle"
          : (v.codesPostaux ? v.codesPostaux.split(" ").slice(0, 3).join(", ") : v.code) +
            (v.population ? ", " + new Intl.NumberFormat("fr-FR").format(v.population) + " hab." : "");
        li.appendChild(nom); li.appendChild(info);
        li.addEventListener("mousedown", function (e) { e.preventDefault(); choisir(i); });
        liste.appendChild(li);
      });
      liste.hidden = false;
      champ.setAttribute("aria-expanded", "true");
      if (actif >= 0) champ.setAttribute("aria-activedescendant", idListe + "-" + actif);
      else champ.removeAttribute("aria-activedescendant");
    }

    function choisir(i) {
      var v = resultats[i];
      if (!v) return;
      champ.value = v.nom;
      fermer();
      surChoix(v);
    }

    // option maPosition : « Ma localisation » proposée en premier (champ vide, ou texte « ma… »)
    var POSITION = { type: "position", nom: "Ma localisation" };
    var avecPosition = function (texte) {
      return options.maPosition && (!texte.trim() || /^m(a( |$| l| p)|oi)/i.test(normaliser(texte))) ? [POSITION] : [];
    };
    champ.addEventListener("focus", function () {
      index().catch(function () {});
      if (options.maPosition && !champ.value.trim()) { resultats = [POSITION]; actif = -1; dessiner(); }
    });
    champ.addEventListener("input", function () {
      var texte = champ.value;
      if (normaliser(texte).length < 2) {
        if (avecPosition(texte).length) { resultats = avecPosition(texte); actif = -1; dessiner(); } else fermer();
        return;
      }
      index().then(function (l) {
        if (champ.value !== texte) return;      // l'utilisateur a continué à taper
        var deps = options.departements ? rechercherDepartements(options.departements(), texte, 3) : [];
        resultats = avecPosition(texte).concat(deps, rechercher(l, texte, (options.adresses ? 5 : 8) - deps.length));
        actif = resultats.length ? 0 : -1;
        if (options.adresses && ressembleAdresse(texte)) {
          // Adresses : demandées après une courte pause de frappe, ajoutées sous les communes
          if (!resultats.length) { liste.innerHTML = '<li class="aucun" role="option" aria-disabled="true">Recherche…</li>'; liste.hidden = false; }
          else dessiner();
          clearTimeout(minuterieAdresse);
          minuterieAdresse = setTimeout(function () {
            if (champ.value !== texte) return;
            chercherAdresses(texte).then(function (adr) {
              if (champ.value !== texte) return;
              resultats = resultats.concat(adr);
              if (actif < 0 && resultats.length) actif = 0;
              dessiner();
            });
          }, 250);
          return;
        }
        dessiner();
      }).catch(function () {
        resultats = []; liste.innerHTML = '<li class="aucun" role="option" aria-disabled="true">Liste des communes indisponible.</li>';
        liste.hidden = false;
      });
    });
    champ.addEventListener("keydown", function (e) {
      if (liste.hidden && e.key !== "ArrowDown") { if (e.key === "Escape") champ.value = ""; return; }
      if (e.key === "ArrowDown") { e.preventDefault(); if (resultats.length) { actif = (actif + 1) % resultats.length; dessiner(); } }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (resultats.length) { actif = (actif - 1 + resultats.length) % resultats.length; dessiner(); } }
      else if (e.key === "Enter") { e.preventDefault(); choisir(actif < 0 ? 0 : actif); }
      else if (e.key === "Escape") { fermer(); }
    });
    champ.addEventListener("blur", function () { setTimeout(fermer, 100); });

    return { afficher: function (texte) { champ.value = texte || ""; } };
  }

  /* Code du département d'un code INSEE */
  function departement(code) {
    if (!code) return "";
    var d = code.slice(0, 2);
    return d === "97" ? code.slice(0, 3) : d;
  }

  window.RechercheVille = { attacher: attacher, trouver: trouver, departement: departement,
                            rechercherDepartements: rechercherDepartements,
                            rechercher: rechercher, normaliser: normaliser, index: index };
})();
