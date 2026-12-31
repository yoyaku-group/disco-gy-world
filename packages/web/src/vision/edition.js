// Only print an inch size if the source actually includes it. The scene
// may use a default radius for an LP with no documented diameter.
export function medium(item, t) {
  const { format, variant, diameter, disc_count } = item.raw
  const count = disc_count > 1 ? disc_count + ' × ' : ''
  if (format !== 'Vinyl') return format || ''
  const size = diameter ? diameter + '″ ' : ''
  return count + size + (variant === 'LP' ? 'LP' : t('Vinyl'))
}

export function editionName(item, t) {
  const { variant } = item.raw
  const detail = variant === 'Promo' ? t('Promo') : variant === 'Limited Edition' ? t('Limited edition') : null
  return [medium(item, t), detail, '#' + item.id].filter(Boolean).join(' · ')
}

export function casePhotos(item) {
  if (item.raw.format !== 'CD') return []
  return ['sleeve_front', 'sleeve_back'].map(role => item.scans.find(s => s.role === role)).filter(Boolean)
}
