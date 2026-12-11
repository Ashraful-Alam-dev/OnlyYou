import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

/**
 * The one door to the embedding model (D-009): `Xenova/all-MiniLM-L6-v2`, 384 dims, mean pooling
 * and normalized, so cosine distance in pgvector = 1 − dot product. Runs only in the worker.
 * The model (~25 MB, 8-bit) downloads from Hugging Face on first use into MODEL_CACHE_DIR.
 */
@Injectable()
export class Embedder {
  private readonly logger = new Logger('Embedder');
  private extractor?: Promise<FeatureExtractionPipeline>;
  readonly model: string;

  constructor(private readonly config: ConfigService) {
    this.model = config.getOrThrow<string>('TRANSFORMER_MODEL');
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extract = await this.load();
    const out = await extract(texts, { pooling: 'mean', normalize: true });
    const vectors = out.tolist() as number[][];
    const dims = this.config.getOrThrow<number>('EMBEDDING_DIMS');
    if (vectors.some((v) => v.length !== dims)) throw new Error(`model gave ${vectors[0]?.length} dims, expected ${dims}`);
    return vectors;
  }

  private load(): Promise<FeatureExtractionPipeline> {
    if (this.config.getOrThrow<string>('EMBEDDING_PROVIDER') !== 'transformers') {
      throw new Error('Only EMBEDDING_PROVIDER=transformers is built (D-009).');
    }
    this.extractor ??= (async () => {
      env.cacheDir = `${this.config.getOrThrow<string>('MODEL_CACHE_DIR')}/transformers`;
      const started = Date.now();
      const p = await pipeline('feature-extraction', this.model, { dtype: 'q8' });
      this.logger.log(`${this.model} ready in ${Date.now() - started} ms`);
      return p;
    })().catch((err: Error) => {
      // A failed download must not stick: the next job tries again.
      this.extractor = undefined;
      throw err;
    });
    return this.extractor;
  }
}
