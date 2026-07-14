#!/usr/bin/env node
require('dotenv').config();

const mysql = require('mysql2/promise');
const redis = require('redis');

const testDatabaseConnection = async () => {
  console.log('\n🔍 Testing MySQL Connection...');
  try {
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 3306,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'utech_crm',
    });

    await connection.ping();
    console.log('✅ MySQL Connection: OK');
    console.log(`   Host: ${process.env.DB_HOST}`);
    console.log(`   Port: ${process.env.DB_PORT}`);
    console.log(`   Database: ${process.env.DB_NAME}`);
    await connection.end();
    return true;
  } catch (error) {
    console.error('❌ MySQL Connection: FAILED');
    console.error(`   Error: ${error.message}`);
    return false;
  }
};

const testRedisConnection = async () => {
  console.log('\n🔍 Testing Redis Connection...');
  return new Promise((resolve) => {
    const client = redis.createClient({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
      password: process.env.REDIS_PASSWORD || undefined,
    });

    client.on('error', (err) => {
      console.error('❌ Redis Connection: FAILED');
      console.error(`   Error: ${err.message}`);
      resolve(false);
    });

    client.on('connect', () => {
      console.log('✅ Redis Connection: OK');
      console.log(`   Host: ${process.env.REDIS_HOST}`);
      console.log(`   Port: ${process.env.REDIS_PORT}`);
      client.quit();
      resolve(true);
    });
  });
};

const runTests = async () => {
  console.log('\n========================================');
  console.log('   U TECH CRM - Connection Diagnostics');
  console.log('========================================');
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);

  const mysqlOk = await testDatabaseConnection();
  const redisOk = await testRedisConnection();

  console.log('\n========================================');
  if (mysqlOk && redisOk) {
    console.log('✅ All services connected successfully!');
    process.exit(0);
  } else {
    console.log('❌ Some services failed. Check above for details.');
    process.exit(1);
  }
};

runTests();

