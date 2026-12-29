import { z } from 'zod';

export const StatisticsLogsSchema = z.object({
  Log_ID: z.number().int(),
  Log_Date: z.string().datetime(),
  Table_Name: z.string().max(75),
  Duration: z.number().int().nullable(),
});

export type StatisticsLogsInput = z.infer<typeof StatisticsLogsSchema>;
