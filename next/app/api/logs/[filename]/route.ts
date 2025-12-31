import { NextResponse } from 'next/server';
import { readFile, stat } from 'fs/promises';
import { join } from 'path';
import { createReadStream } from 'fs';
import { createGunzip } from 'zlib';

const LOG_DIR = process.env.LOG_DIR || '/var/log/poly-lite';

export async function GET(
  request: Request,
  { params }: { params: { filename: string } }
) {
  try {
    const { filename } = params;
    
    if (!filename || !filename.endsWith('.log') && !filename.endsWith('.log.gz')) {
      return NextResponse.json(
        { error: 'Invalid filename' },
        { status: 400 }
      );
    }

    const filePath = join(LOG_DIR, filename);
    const stats = await stat(filePath);

    const url = new URL(request.url);
    const lines = parseInt(url.searchParams.get('lines') || '1000');
    const offset = parseInt(url.searchParams.get('offset') || '0');

    let content: string;

    if (filename.endsWith('.gz')) {
      const gunzip = createGunzip();
      const readStream = createReadStream(filePath);
      const chunks: Buffer[] = [];

      await new Promise((resolve, reject) => {
        readStream
          .pipe(gunzip)
          .on('data', (chunk) => chunks.push(chunk))
          .on('end', resolve)
          .on('error', reject);
      });

      content = Buffer.concat(chunks).toString('utf-8');
    } else {
      content = await readFile(filePath, 'utf-8');
    }

    const allLines = content.split('\n');
    const totalLines = allLines.length;
    
    const startIndex = Math.max(0, totalLines - lines - offset);
    const endIndex = Math.max(0, totalLines - offset);
    
    const displayLines = allLines.slice(startIndex, endIndex);
    const displayContent = displayLines.join('\n');

    return NextResponse.json({
      filename,
      size: stats.size,
      modified: stats.mtime,
      totalLines,
      displayLines: displayLines.length,
      content: displayContent,
    });
  } catch (error) {
    const errorCode = (error as any).code;
    
    if (errorCode === 'ENOENT') {
      return NextResponse.json(
        { 
          error: 'File not found', 
          message: `日志文件不存在，请检查文件名或日志目录配置`,
        },
        { status: 404 }
      );
    }
    
    console.error('Error reading log file:', error);
    return NextResponse.json(
      { error: 'Failed to read log file', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
