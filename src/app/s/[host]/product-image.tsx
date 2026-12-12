import { storeBase } from "@/app/_lib/storefront";
import { Picture, type PictureProps } from "./picture";

/** Server components: reads the store's base path itself. */
export async function ProductImage(props: Omit<PictureProps, "base">) {
  return <Picture {...props} base={await storeBase()} />;
}
