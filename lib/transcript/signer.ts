import { z } from "zod";

/**
 * Who signs an official copy. Their name and title print under the signature
 * line; the signature and the date are always written by hand.
 */
export const signerSchema = z.object({
  name: z.string().trim().min(1, "Add the signer's name").max(80),
  title: z.string().trim().min(1, "Add the signer's title").max(80),
});

export type Signer = z.infer<typeof signerSchema>;

/** The first one is picked unless staff choose another. */
export const SIGNERS: readonly Signer[] = [
  { name: "Hunter Thompson", title: "Head of School" },
  { name: "Laura Manke", title: "Assistant Head of School" },
];
