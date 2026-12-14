import type {
  ChangePresentation,
  ChangePresentationRecord,
  PresentationAsset,
  PresentationReceipt,
  PresentationRecovery,
} from "@shared/changePresentation";
import { hostedPresentation, nativePresentationMedia } from "@shared/presentationDestination";
import { AttachmentUploadError, type Forge, sameAttachmentDestination } from "../forge";
import { noteStep } from "../session/requestLimit";
import type { PresentationLedger } from "./changePresentations";
import { hostWords } from "./storyHostWords";
import { readAsset } from "./storyRetainedMedia";

export function nativeAssets(story: ChangePresentation): PresentationAsset[] {
  if (!nativePresentationMedia(story.destination)) return [];
  const ids = new Set(
    story.views.flatMap((view) => [...view.before, ...view.after].map((entry) => entry.asset)),
  );
  return story.assets.filter((asset) => ids.has(asset.id));
}

export function receiptMatches(
  story: ChangePresentation,
  asset: PresentationAsset,
  receipt: PresentationReceipt,
): boolean {
  return (
    hostedPresentation(story.destination) &&
    receipt.digest === asset.uploadSha256 &&
    receipt.mediaType === asset.mediaType &&
    sameAttachmentDestination(receipt.destination, story.destination)
  );
}

/** The story's files sent where its project lives, each under a receipt kept in its change's ledger. */
export class StoryAttachments {
  constructor(
    private readonly host: {
      tasks: PresentationLedger;
      mediaDir: (taskId: string) => string;
      ledger: (
        taskId: string,
        branch: string | undefined,
        number?: number,
      ) => ChangePresentationRecord;
      required: (record: ChangePresentationRecord | undefined) => ChangePresentationRecord;
    },
  ) {}

  /** Send each selected file once, by its receipt; a failed or uncertain upload stops before any write. */
  async upload(
    story: ChangePresentation,
    branch: string,
    forge: Forge,
    destination: PresentationReceipt["destination"],
    recovery?: PresentationRecovery,
  ): Promise<Map<string, string>> {
    const urls = new Map<string, string>();
    const [words, assets] = [hostWords(forge), nativeAssets(story)];
    for (const [index, asset] of assets.entries()) {
      if (!forge.attachments)
        throw new Error("Native evidence publication is not available on this host.");
      let receipt = this.receipt(story, branch, asset);
      if (receipt?.state === "sending" || receipt?.state === "uncertain") {
        this.keepReceipt(story, branch, { ...receipt, state: "uncertain" });
        if (!recovery?.retryUploads?.includes(asset.uploadSha256))
          throw new Error(
            `An attachment may already exist on ${words.place}. Disclose this possible orphan on a card before asking for a deliberate new attempt; then pass recovery.retryUploads with digest ${asset.uploadSha256}. No upload was resent.`,
          );
        receipt = { ...receipt, possibleOrphan: true };
      }
      if (receipt?.state === "confirmed" && receipt.url) {
        urls.set(asset.id, receipt.url);
        continue;
      }
      const bytes = await readAsset(this.host.mediaDir, story, asset).catch((error: unknown) => {
        this.keepReceipt(story, branch, {
          destination: destination,
          digest: asset.uploadSha256,
          mediaType: asset.mediaType,
          state: "unavailable",
          problem: "The retained evidence is unavailable or changed.",
        });
        throw error;
      });
      receipt = {
        ...(receipt?.possibleOrphan ? { possibleOrphan: true } : {}),
        destination: destination,
        digest: asset.uploadSha256,
        mediaType: asset.mediaType,
        state: "sending",
      };
      this.keepReceipt(story, branch, receipt);
      noteStep(`uploading media ${index + 1} of ${assets.length} to ${words.place}`); // i18n-exempt: a step served to the crew
      try {
        const uploaded = await forge.attachments.upload(destination, {
          bytes,
          sha256: asset.uploadSha256,
          mediaType: asset.mediaType,
        });
        receipt = { ...receipt, state: "confirmed", url: uploaded.url };
        this.keepReceipt(story, branch, receipt);
        urls.set(asset.id, uploaded.url);
      } catch (error) {
        this.keepReceipt(story, branch, {
          ...receipt,
          state: error instanceof AttachmentUploadError ? error.outcome : "uncertain",
          problem:
            error instanceof AttachmentUploadError
              ? error.message
              : "The upload outcome was not confirmed. Do not resend automatically; disclose the possible orphan before asking for another attempt.",
        });
        throw error;
      }
    }
    return urls;
  }

  receipt(
    story: ChangePresentation,
    branch: string,
    asset: PresentationAsset,
    number?: number,
  ): PresentationReceipt | undefined {
    return this.host
      .ledger(story.taskId, branch, number)
      .receipts.find((receipt) => receiptMatches(story, asset, receipt));
  }
  private keepReceipt(story: ChangePresentation, branch: string, next: PresentationReceipt): void {
    this.host.tasks.delivery.updateChangePresentation(
      story.taskId,
      (record) => ({
        ...this.host.required(record),
        receipts: [
          ...this.host
            .required(record)
            .receipts.filter(
              (receipt) =>
                !(
                  receipt.digest === next.digest &&
                  receipt.mediaType === next.mediaType &&
                  sameAttachmentDestination(receipt.destination, next.destination)
                ),
            ),
          next,
        ],
      }),
      branch,
    );
  }
}
