# Create once

Call `write_jsx_component({ fileId, jsx })` with this module and save `createdComponents[0].id`. This places nothing.

```tsx
export default function DeliveryNotice({
  title = "Out for delivery",
  density = "regular",
  accent = "#176649",
  children = <span layer-name="Delivery detail">Arrives by 6 PM</span>,
  icon,
}: {
  title?: string;
  density?: "regular" | "compact";
  /** @control color */
  accent?: string;
  children?: JSX.Element;
  icon?: JSX.Element;
}) {
  return (
    <div
      layer-name="Delivery notice"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: density === "compact" ? 8 : 16,
      }}
    >
      {icon}
      <div
        layer-name="Delivery information"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <span layer-name="Delivery status" style={{ color: accent }}>
          {title}
        </span>
        {children}
      </div>
    </div>
  );
}
```

# Place two instances

Pass each snippet to its own `write_jsx` call with `mode: "insert-children"`. After an interrupted call, check for an existing instance first.

```tsx
import DeliveryNotice from "paper:components/<componentId>";

<DeliveryNotice />;
```

```tsx
import DeliveryNotice from "paper:components/<componentId>";

<DeliveryNotice title="Delivered" density="compact">
  <span layer-name="Delivery detail">Left at reception</span>
</DeliveryNotice>;
```

# Change only the second instance

Pass this to `update_props`. `set_text_content` on the rendered status would mask later changes to `title`.

```json
{
  "fileId": "<fileId>",
  "updates": [
    {
      "nodeIds": ["<secondInstanceId>"],
      "props": { "title": "Collected" },
      "resetProps": ["density"]
    }
  ]
}
```

Pass this to `write_jsx` to fill the empty icon slot. To change "Left at reception", edit that supplied layer in place.

```json
{
  "fileId": "<fileId>",
  "targetNodeId": "<secondInstanceId>",
  "slot": "icon",
  "mode": "insert-children",
  "jsx": "<svg layer-name=\"Collection mark\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\"><path d=\"M2 8l4 4 8-8\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"2\" /></svg>"
}
```

Check that only the second instance changed and that `overriddenLayerIds` is empty.

# Change every instance

To widen the gap between status and detail everywhere, check every use first (`components.md`).
Read fresh source with `get_jsx_component`, change the inner `gap` from 4 to 6, and send the full module with its `$id` values and the `componentId` to `write_jsx_component`.
Check that both instances show the 6px gap, that the second keeps its title and slots, and report any override that masks it.
