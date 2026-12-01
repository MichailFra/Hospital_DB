const mysql = require('mysql2/promise');

// Δημιουργία Connection Pool για μέγιστη απόδοση και σταθερότητα
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',            
    password: process.env.DB_PASSWORD || '', 
    database: 'Ergasiav8',     // Το όνομα της βάσης
    waitForConnections: true,
    connectionLimit: 10,       // Μέγιστος αριθμός ταυτόχρονων συνδέσεων
    queueLimit: 0
});

module.exports = pool;