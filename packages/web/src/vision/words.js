import { useLanguage } from '../lib/words'

const fr = {
  'Compact view': 'Réduire le visuel',
  'Crate': 'Bac', 'Grid': 'Grille', 'Close': 'Fermer', 'Previous': 'Précédent', 'Next': 'Suivant',
  'Full screen': 'Plein écran', 'Exit full screen': 'Quitter le plein écran', 'Vinyl': 'Vinyle',
  'Record': 'Disque', 'Side': 'Face', 'Sides': 'Faces', 'Tracklist': 'Pistes', 'Edition videos': 'Vidéos de la fiche',
  'Gallery': 'Galerie', 'Flip': 'Retourner', 'Slide out': 'Sortir le disque', 'Put away': 'Ranger',
  'Spin': 'Faire tourner', 'Stop': 'Arrêter', 'Inspect in 3D': 'Voir en 3D', 'Flat view': 'Vue 2D',
  'Drag to rotate': 'Glisser pour orienter', 'Label order unconfirmed': 'Ordre des macarons non confirmé',
  'No verified label': 'Macaron non vérifié', 'Unassigned side': 'Face non confirmée',
  'Sleeve': 'Pochette', 'Artwork': 'Visuel', 'Image': 'Image', 'Source': 'Source',
  'No verified scans for this edition.': 'Aucun visuel vérifié pour cette édition.',
  'This is a digital edition.': 'Cette édition est numérique.',
  'No physical preview for this format.': 'Aucun aperçu physique pour ce format.',
  'The tracklist is unavailable.': 'La liste des pistes est indisponible.',
  'This edition could not be loaded.': 'Impossible de charger cette édition.',
  'Try again': 'Réessayer', 'Loading': 'Chargement', 'No records in this crate.': 'Ce bac est vide.',
  'Open the crate': 'Ouvrir le bac', 'Explore in 3D': 'Explorer en 3D',
  'Videos belong to the release.': 'Vidéos associées à cette édition.',
  'Allow YouTube': 'Autoriser YouTube', 'Cancel': 'Annuler', 'YouTube choice': 'Choix YouTube',
  'YouTube will receive your IP address and may use cookies.': 'YouTube recevra votre adresse IP et pourra utiliser des cookies.',
  'No videos for this edition.': 'Aucune vidéo pour cette édition.',
  'Play video': 'Lire la vidéo', 'Close video': 'Fermer la vidéo',
  'Select a groove': 'Sélectionner un sillon', 'Back to the map': 'Retour à la carte',
}

export function useCopy() {
  const [language] = useLanguage()
  return word => language === 'fr' ? fr[word] || word : word
}
