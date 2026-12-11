import {z} from 'zod';
const status=z.object({connected:z.boolean(),name:z.string(),code:z.string().optional(),url:z.string().optional(),expiresAt:z.number().optional(),message:z.string().optional()});
export const contract={idPublishCommit:{input:z.object({repository_id:z.string().regex(/^[0-9]+$/),branch:z.string().max(200),commit_sha:z.string().regex(/^[0-9a-f]{40}$/),commit_json:z.string().max(1500000)}),output:z.unknown()},idStatus:{input:z.object({}),output:status},idBegin:{input:z.object({name:z.string().min(1).max(80)}),output:status},idPoll:{input:z.object({}),output:status},idDisconnect:{input:z.object({confirm:z.literal(true)}),output:status}};
export type Status=z.infer<typeof status>;
