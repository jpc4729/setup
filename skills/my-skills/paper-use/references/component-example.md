# Delivery notice

Use this example to distinguish a prop edit, a slot edit and a shared change. It assumes a requested component and two instances on a design-owned board. Substitute actual ids and the project's tokens. Check for an existing definition, instances and slot content before each insert, including after an interrupted call.

## Create once

Pass this module as `jsx` to `write_jsx_component({ fileId, jsx })` only for a new definition. Save `createdComponents[0].id`. Nothing has been placed yet.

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

## Place two instances

Use the id in both imports. Pass each snippet separately as `jsx` to `write_jsx({ fileId, targetNodeId, mode: "insert-children", jsx })` on the intended container. Confirm the instance ids from the resulting tree. The first uses the default detail. The second supplies its own layer.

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

## Change only the second instance

To change the status and return to regular spacing, pass this to `update_props`. Editing the rendered status with `set_text_content` would mask future changes to `title`.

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

To fill the empty icon slot, pass this to `write_jsx`. To change “Left at reception”, edit that supplied layer in place.

```json
{
  "fileId": "<fileId>",
  "targetNodeId": "<secondInstanceId>",
  "slot": "icon",
  "mode": "insert-children",
  "jsx": "<svg layer-name=\"Collection mark\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\"><path d=\"M2 8l4 4 8-8\" fill=\"none\" stroke=\"currentColor\" strokeWidth=\"2\" /></svg>"
}
```

Read both instances back with `get_jsx`. Check `overriddenLayerIds` in the `update_props` result and compare before and after screenshots. Only the second should show “Collected”, the mark and its supplied detail. Both should have 16px padding. If a text override still shows the old status, [inspect it before a reset](components.md#preserve-overrides).

## Change the shared layout

If asked to widen the space between the status and detail everywhere, [check every use](components.md#check-every-use). Read fresh source with `get_jsx_component`. Change only the inner gap from 4 to 6 and submit the full module with its existing `$id` values and `componentId` to `write_jsx_component`.

Verify the 6px gap on both instances unless an override masks it. Confirm the first still shows the default content and the second keeps its title and both supplied slots. Report any masked changes. Finish with `finish_working_on_nodes` on the affected artboards.
