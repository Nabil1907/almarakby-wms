import { ItemLocationsEditor, type ItemDetailData } from '../components/item-editors';
import { useName } from '../lib/name';
import { usePermission } from '../lib/permissions';
import { S } from '../i18n';

/** The item's locations in the user's own warehouses; editable for holders of items.edit_location. */
export function ItemEditorsLocations({ item }: { item: ItemDetailData }) {
  const canEdit = usePermission('items.edit_location');
  const name = useName();
  if (canEdit) return <ItemLocationsEditor item={item} />;
  return (
    <div className="ds-dsec">
      <h3>{S.md.opItems.yourLocations}</h3>
      {item.locations.length === 0 ? <p className="ds-muted">{S.md.items.noLocations}</p> : <ul>{item.locations.map((l) => <li key={l.id}>{name(l.location)}</li>)}</ul>}
    </div>
  );
}
