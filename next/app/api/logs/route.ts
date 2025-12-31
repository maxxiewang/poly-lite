import { NextResponse } from 'next/server';
import { readdir, stat } from 'fs/promises';
import { join } from 'path';

const LOG_DIR = process.env.LOG_DIR || '/var/log/poly-lite';

export async function GET() {
  try {
    const files = await readdir(LOG_DIR);
    const logFiles = [];

    for (const file of files) {
      const filePath = join(LOG_DIR, file);
      const stats = await stat(filePath);

      if (stats.isFile() && (file.endsWith('.log') || file.endsWith('.log.gz'))) {
        logFiles.push({
          name: file,
          size: stats.size,
          modified: stats.mtime,
          isCompressed: file.endsWith('.gz'),
        });
      }
    }

    logFiles.sort((a, b) => b.modified.getTime() - a.modified.getTime());

    return NextResponse.json({ files: logFiles });
  } catch (error) {
    const errorCode = (error as any).code;

    if (errorCode === 'ENOENT') {
      return NextResponse.json(
        {
          error: 'Log directory not found',
          message: `日志目录 ${LOG_DIR} 不存在，请确保已配置正确的日志目录路径`,
          files: []
        },
        { status: 200 }
      );
    }

    console.error('Error reading log directory:', error);
    return NextResponse.json(
      { error: 'Failed to read log files', details: error instanceof Error ? error.message : 'Unknown error', files: [] },
      { status: 500 }
    );
  }
}
