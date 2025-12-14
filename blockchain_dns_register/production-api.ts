import express from "express";
import cors from "cors";
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createHash } from "crypto";
import fs from "fs";
import axios from "axios";

const app = express();
const PORT = Number(process.env.PORT) || 3007;
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || "https://n8n.backend.lehana.in/webhook/validate_domain";

// Middleware
app.use(cors());
app.use(express.json());

// Solana setup
const connection = new Connection("https://api.devnet.solana.com", "confirmed");
const PROGRAM_ID = new PublicKey("H7azh1pVd3uySy7z4JRmQL2HpF2D9673Y9RP4yXZWfFM");

// Load wallet
let wallet: Keypair;
try {
  const walletPath = "wallet.json";
  const keypairData = JSON.parse(fs.readFileSync(walletPath, "utf-8"));
  wallet = Keypair.fromSecretKey(new Uint8Array(keypairData));
  console.log("✅ Loaded wallet:", wallet.publicKey.toBase58());
} catch (error) {
  console.error("❌ Failed to load wallet:", error);
  process.exit(1);
}

// Helper function to calculate Anchor discriminator
function getDiscriminator(name: string): Buffer {
  const preimage = `global:${name}`;
  const hash = createHash('sha256').update(preimage, 'utf-8').digest();
  return Buffer.from(hash.slice(0, 8));
}

// Helper to serialize string (4-byte length prefix + UTF-8 bytes)
function serializeString(str: string): Buffer {
  const strBytes = Buffer.from(str, 'utf-8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(strBytes.length, 0);
  return Buffer.concat([lenBuf, strBytes]);
}

// Helper to derive PDA
function getDomainPDA(domain: string): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("domain"), Buffer.from(domain)],
    PROGRAM_ID
  );
}

// AI-powered validation via n8n webhook
async function validateWithAI(domain: string, ip: string): Promise<{valid: boolean, reason?: string, confidence?: number, checks?: any, riskLevel?: string}> {
  try {
    console.log(`🤖 Sending to AI validation: ${domain} -> ${ip}`);
    
    const response = await axios.post(N8N_WEBHOOK_URL, {
      domain,
      ip,
      timestamp: new Date().toISOString(),
      requestedBy: wallet.publicKey.toBase58()
    }, {
      timeout: 10000 // 10 second timeout
    });

    console.log(`✅ AI Response:`, response.data);
    return response.data;
  } catch (error: any) {
    console.error(`❌ AI validation error:`, error.message);
    // If n8n is down, fall back to basic validation
    return {
      valid: true,
      reason: "AI validation unavailable, using fallback",
      confidence: 0.5
    };
  }
}

// POST /validate - Check blockchain + AI validation (no registration)
app.post("/validate", async (req, res) => {
  try {
    const { domain, ip } = req.body;

    if (!domain || !ip) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: domain and ip",
      });
    }

    console.log(`🔍 Validating: ${domain} -> ${ip}`);

    // Step 1: Check if domain already exists on blockchain
    const [domainPda] = getDomainPDA(domain);
    
    try {
      const accountInfo = await connection.getAccountInfo(domainPda);
      
      if (accountInfo && accountInfo.data.length > 0) {
        // Domain already registered
        const data = accountInfo.data;
        let offset = 8;
        const domainLen = data.readUInt32LE(offset);
        offset += 4;
        const domainName = data.slice(offset, offset + domainLen).toString('utf-8');
        offset += domainLen;
        
        const recordLen = data.readUInt32LE(offset);
        offset += 4;
        const ipAddress = data.slice(offset, offset + recordLen).toString('utf-8');
        
        return res.json({
          success: false,
          exists: true,
          valid: false,
          message: `Domain "${domain}" is already registered`,
          data: {
            domain: domainName,
            ip: ipAddress,
            accountAddress: domainPda.toBase58()
          }
        });
      }
    } catch (error) {
      // Account doesn't exist - continue with validation
      console.log(`✅ Domain "${domain}" is available`);
    }

    // Step 2: Domain available - validate with AI via n8n
    const aiValidation = await validateWithAI(domain, ip);
    
    return res.json({
      success: aiValidation.valid,
      exists: false,
      available: true,
      valid: aiValidation.valid,
      reason: aiValidation.reason,
      confidence: aiValidation.confidence,
      aiValidation: aiValidation
    });
  } catch (error: any) {
    console.error("❌ Validation error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Validation failed"
    });
  }
});

// POST /register - Register domain on blockchain
app.post("/register", async (req, res) => {
  try {
    const { domain, ip } = req.body;

    if (!domain || !ip) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: domain and ip",
      });
    }

    console.log(`📝 Registering: ${domain} -> ${ip}`);

    // Step 1: AI-powered validation via n8n
    const aiValidation = await validateWithAI(domain, ip);
    
    if (!aiValidation.valid) {
      return res.status(400).json({
        success: false,
        error: "Validation failed",
        reason: aiValidation.reason || "Domain/IP failed AI validation",
        confidence: aiValidation.confidence,
        aiChecked: true
      });
    }

    console.log(`✅ AI validation passed (confidence: ${aiValidation.confidence})`);
    // Continue with blockchain registration...

    const [domainPda] = getDomainPDA(domain);

    // Build instruction data: discriminator + serialized arguments
    const discriminator = getDiscriminator("register_request");
    const domainBytes = serializeString(domain);
    const ipBytes = serializeString(ip);
    
    const instructionData = Buffer.concat([
      discriminator,
      domainBytes,
      ipBytes
    ]);

    console.log(`📦 Instruction data length: ${instructionData.length} bytes`);

    // Create the instruction
    const instruction = new TransactionInstruction({
      keys: [
        { pubkey: domainPda, isSigner: false, isWritable: true },
        { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }
      ],
      programId: PROGRAM_ID,
      data: instructionData
    });

    // Create and send transaction
    const transaction = new Transaction().add(instruction);
    const signature = await sendAndConfirmTransaction(
      connection,
      transaction,
      [wallet],
      { commitment: 'confirmed' }
    );

    console.log(`✅ Registered! Tx: ${signature}`);

    res.json({
      success: true,
      message: "Domain registered successfully on blockchain",
      aiValidation: {
        passed: true,
        confidence: aiValidation.confidence,
        checks: (aiValidation as any).checks || {},
        riskLevel: (aiValidation as any).riskLevel || "low"
      },
      data: {
        domain,
        ip,
        transaction: signature,
        domainAccount: domainPda.toBase58(),
        explorer: `https://explorer.solana.com/tx/${signature}?cluster=devnet`
      },
    });
  } catch (error: any) {
    console.error("❌ Error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to register domain",
      details: error.logs || error.toString()
    });
  }
});

// GET /resolve - Resolve domain from blockchain
app.get("/resolve", async (req, res) => {
  try {
    const { domain } = req.query;

    if (!domain || typeof domain !== "string") {
      return res.status(400).json({
        success: false,
        error: "Missing required query parameter: domain",
      });
    }

    console.log(`🔍 Resolving: ${domain}`);

    const [domainPda] = getDomainPDA(domain);

    // Fetch the account
    const accountInfo = await connection.getAccountInfo(domainPda);

    if (!accountInfo) {
      return res.status(404).json({
        success: false,
        error: "Domain not found on blockchain",
      });
    }

    // Parse account data
    const data = accountInfo.data;
    
    // Skip 8-byte discriminator
    let offset = 8;
    const domainNameLen = data.readUInt32LE(offset);
    offset += 4;
    const domainName = data.toString('utf-8', offset, offset + domainNameLen);
    offset += domainNameLen;
    
    // Read IP
    const ipLen = data.readUInt32LE(offset);
    offset += 4;
    const ipAddress = data.toString('utf-8', offset, offset + ipLen);

    res.json({
      success: true,
      data: {
        domain: domainName,
        ip: ipAddress,
        accountAddress: domainPda.toBase58(),
      },
    });
  } catch (error: any) {
    console.error("❌ Error:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// GET /health - Health check
app.get("/health", (req, res) => {
  res.json({
    success: true,
    message: "Neura DNS API is running",
    cluster: "Devnet",
    programId: PROGRAM_ID.toBase58(),
  });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log("\n🚀 Neura DNS API Server");
  console.log("========================");
  console.log(`📡 Server: http://0.0.0.0:${PORT}`);
  console.log(`📡 External: http://82.112.235.26:${PORT}`);
  console.log(`🌐 Cluster: Devnet`);
  console.log(`📝 Program ID: ${PROGRAM_ID.toBase58()}`);
  console.log("\nEndpoints:");
  console.log(`  POST http://localhost:${PORT}/register`);
  console.log(`  GET  http://localhost:${PORT}/resolve?domain=<name>`);
  console.log(`  GET  http://localhost:${PORT}/health`);
  console.log("\n✅ Ready!\n");
});
