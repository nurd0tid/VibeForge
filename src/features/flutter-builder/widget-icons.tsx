import { createElement } from 'react';
import {
  AlignCenter, Badge, Blocks, Box, ChevronsUpDown, CircleDot, CirclePlus, Component, CreditCard, Droplet, Expand, FileText, FlipHorizontal, GalleryHorizontal, Grid2x2, Image, Layers, LineChart, List,
  Loader, Maximize, MessageSquare, Minus, Move3d, MousePointer, MousePointerClick, MoveVertical, PanelBottom, PanelLeft, PanelRight, Ratio, RectangleHorizontal, Rows3, Columns3, ScrollText, SeparatorVertical,
  SlidersHorizontal, Smartphone, Square, SquareCheck, SquareChevronDown, SquareDashed, SquarePlus, Star, Tags, TextCursorInput, Timer, ToggleRight, Type, WrapText, Crosshair, ListChecks,
  BarChart3, Barcode, CalendarDays, FileCode, GalleryHorizontalEnd, GalleryVerticalEnd, Grab, PanelTop, PieChart, RectangleEllipsis, Signature, SquareDashedMousePointer, Table,
  type LucideIcon,
} from 'lucide-react';

/** One icon per widget type, shared by the catalog, the widget tree, the inspector header and the canvas selection label. */
const icons: Record<string, LucideIcon> = {
  Scaffold: Smartphone, Text: Type, Column: Rows3, Row: Columns3, Container: Square, Image, Button: RectangleHorizontal, Stack: Layers, Card: CreditCard, CardFront: CreditCard, CardBack: CreditCard,
  ListView: List, GridView: Grid2x2, Spacer: MoveVertical, Divider: Minus, VerticalDivider: SeparatorVertical, PageView: GalleryHorizontal, Expanded: Expand, Flexible: Expand, Wrap: WrapText,
  Align: Crosshair, Center: AlignCenter, AspectRatio: Ratio, Blur: Droplet, Transform: Move3d, SingleChildScrollView: ScrollText, SizedBox: Maximize, Padding: Box, Positioned: Crosshair,
  FlippableCard: FlipHorizontal, Expandable: ChevronsUpDown, ExpandableHeader: ChevronsUpDown, ExpandableCollapsed: ChevronsUpDown, ExpandableExpanded: ChevronsUpDown,
  Badge, Icon: Star, LineChart, ProgressBar: Loader, Timer, Tooltip: MessageSquare, MouseRegion: MousePointer, LottieAnimation: Loader, RiveAnimation: Loader,
  TextField: TextCursorInput, CreditCardForm: CreditCard, MediaDisplay: Image, Checkbox: SquareCheck, CheckboxListTile: SquareCheck, CheckboxGroup: ListChecks, Switch: ToggleRight, SwitchListTile: ToggleRight, Slider: SlidersHorizontal,
  RadioButton: CircleDot, Dropdown: SquareChevronDown, ChoiceChips: Tags, RatingBar: Star, CountController: SquarePlus, Form: FileText,
  BarChart: BarChart3, PieChart, Barcode, Markdown: FileCode, DataTable: Table, Carousel: GalleryHorizontalEnd, Calendar: CalendarDays, PinCode: RectangleEllipsis, Signature,
  SwipeableStack: GalleryVerticalEnd, StickyHeader: PanelTop, Draggable: Grab, DragTarget: SquareDashedMousePointer,
  ComponentInstance: Component, ChildSlot: SquareDashed, BuilderSlot: SquareDashed, SlotFill: SquareDashed,
  Drawer: PanelLeft, EndDrawer: PanelRight, BottomBar: PanelBottom, FloatingActionButton: CirclePlus, AppBarAction: MousePointerClick,
};

export function widgetIcon(type: string): LucideIcon {
  return icons[type] ?? Blocks;
}

export function WidgetIcon({ type, className }: { type: string; className?: string }) {
  // The icon is a lookup of a static component, not a component created during render.
  return createElement(widgetIcon(type), { 'aria-hidden': true, className });
}
