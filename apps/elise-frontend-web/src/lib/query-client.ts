import {
  QueryClient,
  type DefaultError,
  type QueryClientConfig,
  type QueryExecuteOptions,
  type QueryKey,
} from "@tanstack/react-query";
import { retryRead } from "#/lib/engine-timeout";

class ScreenRetryQueryClient extends QueryClient {
  override query<
    TQueryFnData,
    TError = DefaultError,
    TData = TQueryFnData,
    TQueryData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = never,
  >(options: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>): Promise<TData> {
    return super.query({ ...options, retry: options.retry ?? false });
  }
}

const CONFIG: QueryClientConfig = {
  defaultOptions: { queries: { staleTime: 1000 * 60 * 5, retry: retryRead } },
};

export const createQueryClient = (): QueryClient => new ScreenRetryQueryClient(CONFIG);
