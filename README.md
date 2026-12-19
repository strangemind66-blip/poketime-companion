# PokéTime Companion

Userscript d'automatisation pour PokéTime Idle (https://poketime-idle.com).

- `chargeur.user.js` : à installer une seule fois dans Violentmonkey. Il télécharge `companion.js`, vérifie son empreinte
  SHA-256 (`version.json`), met chaque nouvelle version à l'essai et revient à la précédente en cas de problème.
- `companion.js` : le companion lui-même, mis à jour automatiquement par le suivi programmé.
- `version.json` : version courante et empreinte de `companion.js`.

Aucune donnée de partie n'est publiée ici.
